// Sentry MUST be imported first
import './instrument';

import { getConfig } from './config/unifiedConfig';
import { createLogger } from './utils/logger';
import { getPrisma, disconnectPrisma } from './utils/db';
import { HealthRepository } from './repositories/HealthRepository';
import { HealthService } from './services/healthService';
import { HealthController } from './controllers/HealthController';
import { AuthRepository } from './repositories/AuthRepository';
import { AuthService } from './services/authService';
import { AuthController } from './controllers/AuthController';
import { DevEmailSender, DevOtpSender } from './services/senders';
import { GoogleAuthLibraryVerifier } from './services/googleTokenVerifier';
import { HybridNotificationSender, ResendEmailSender } from './services/resendEmailSender';
import { TextBeeSmsSender } from './services/textBeeSmsSender';
import { DevStorageProvider, S3StorageProvider } from './services/storageProvider';
import { UploadRepository } from './repositories/UploadRepository';
import { UploadService } from './services/uploadService';
import { UploadController } from './controllers/UploadController';
import { SchoolRepository } from './repositories/SchoolRepository';
import { SchoolService } from './services/schoolService';
import { SchoolController } from './controllers/SchoolController';
import { CatalogRepository } from './repositories/CatalogRepository';
import { CatalogService } from './services/catalogService';
import { CatalogController } from './controllers/CatalogController';
import { InventoryRepository } from './repositories/InventoryRepository';
import { InventoryService } from './services/inventoryService';
import { InventoryController } from './controllers/InventoryController';
import { UserRepository } from './repositories/UserRepository';
import { UserService } from './services/userService';
import { UserController } from './controllers/UserController';
import { ContentRepository } from './repositories/ContentRepository';
import { ContentService } from './services/contentService';
import { ContentController } from './controllers/ContentController';
import { OrderRepository } from './repositories/OrderRepository';
import { OrderService } from './services/orderService';
import { OrderController } from './controllers/OrderController';
import { PaymentRepository } from './repositories/PaymentRepository';
import { PaymentService } from './services/paymentService';
import { PaymentController } from './controllers/PaymentController';
import { DevPaymentProvider, RazorpayPaymentProvider } from './services/paymentGateway';
import { startPaymentTimeoutJob } from './jobs/paymentTimeoutJob';
import { AfterSaleRepository } from './repositories/AfterSaleRepository';
import { AfterSaleService } from './services/afterSaleService';
import { AfterSaleController } from './controllers/AfterSaleController';
import { NotificationRepository } from './repositories/NotificationRepository';
import { NotificationService } from './services/notificationService';
import { NotificationController } from './controllers/NotificationController';
import { DevNotificationSender } from './services/notificationSender';
import { startNotificationWorkerJob } from './jobs/notificationWorkerJob';
import { AuditRepository } from './repositories/AuditRepository';
import { AuditService } from './services/auditService';
import { DashboardRepository } from './repositories/DashboardRepository';
import { DashboardService } from './services/dashboardService';
import { DashboardController } from './controllers/DashboardController';
import { StaffRepository } from './repositories/StaffRepository';
import { StaffService } from './services/staffService';
import { StaffController } from './controllers/StaffController';
import { PincodeRepository } from './repositories/PincodeRepository';
import { PincodeService } from './services/pincodeService';
import { PincodeController } from './controllers/PincodeController';
import { DeviceRepository } from './repositories/DeviceRepository';
import { DeviceService } from './services/deviceService';
import { DeviceController } from './controllers/DeviceController';
import { DevPushSender, FirebasePushSender } from './services/pushSender';
import { InMemoryOrderEventBus } from './services/orderEventBus';
import { HttpCacheRevalidator, NoopCacheRevalidator } from './services/cacheRevalidator';
import { createAuthMiddleware } from './middleware/authMiddleware';
import { createApp } from './app';

const config = getConfig();
const logger = createLogger(config.logLevel);
const prisma = getPrisma();

// Health module
const healthRepository = new HealthRepository(prisma);
const healthService = new HealthService(healthRepository);
const healthController = new HealthController(healthService);

// Auth module
const authRepository = new AuthRepository(prisma);
const textBeeSmsSender = config.notifications.smsApiKey
  ? new TextBeeSmsSender(
      config.notifications.smsApiKey,
      logger,
      config.notifications.smsDeviceId || undefined
    )
  : null;
const otpSender = textBeeSmsSender ?? new DevOtpSender(logger, config.isProduction);
const resendEmailSender = config.notifications.emailApiKey
  ? new ResendEmailSender(
      config.notifications.emailApiKey,
      config.notifications.emailFrom,
      logger
    )
  : null;
const emailSender = resendEmailSender ?? new DevEmailSender(logger, config.isProduction);
const googleTokenVerifier =
  config.auth.googleClientIds.length > 0
    ? new GoogleAuthLibraryVerifier(config.auth.googleClientIds)
    : undefined;
const authService = new AuthService(
  authRepository,
  otpSender,
  emailSender,
  config.auth,
  googleTokenVerifier
);
const authController = new AuthController(authService, {
  isProduction: config.isProduction,
  accessTokenTtlSec: config.auth.accessTokenTtlSec,
  refreshTokenTtlMs: config.auth.refreshTokenTtlMs,
});
const authMiddleware = createAuthMiddleware(config.auth.jwtAccessSecret, authRepository);

// Uploads module
const storageProvider = config.storage.isConfigured
  ? new S3StorageProvider(config.storage)
  : new DevStorageProvider(logger, config.isProduction);
const uploadRepository = new UploadRepository(prisma);
const uploadService = new UploadService(uploadRepository, storageProvider);
const uploadController = new UploadController(uploadService);

// Schools module
const schoolRepository = new SchoolRepository(prisma);
const schoolService = new SchoolService(schoolRepository, uploadService);
const schoolController = new SchoolController(schoolService);

// Audit log service (immutable append-only)
const auditRepository = new AuditRepository(prisma);
const auditService = new AuditService(auditRepository);

// Catalog module
const cacheRevalidator =
  config.storefront.revalidateUrl && config.storefront.revalidateSecret
    ? new HttpCacheRevalidator(
        config.storefront.revalidateUrl,
        config.storefront.revalidateSecret,
        logger
      )
    : new NoopCacheRevalidator();
const catalogRepository = new CatalogRepository(prisma);
const catalogService = new CatalogService(
  catalogRepository,
  uploadService,
  cacheRevalidator,
  auditService
);
const catalogController = new CatalogController(catalogService);

// Device push token module (mobile FCM + web push)
const deviceRepository = new DeviceRepository(prisma);
const deviceService = new DeviceService(deviceRepository);
const deviceController = new DeviceController(deviceService);
const pushSender = config.notifications.pushConfigured
  ? new FirebasePushSender({
      projectId: config.notifications.firebaseProjectId,
      clientEmail: config.notifications.firebaseClientEmail,
      privateKey: config.notifications.firebasePrivateKey,
    })
  : new DevPushSender(logger, config.isProduction);

// Notifications module (staff alerts + PostgreSQL outbox worker)
const notificationRepository = new NotificationRepository(prisma);
const devNotificationSender = new DevNotificationSender(logger, config.isProduction);
const smsNotificationSender = textBeeSmsSender ?? devNotificationSender;
const notificationSender = resendEmailSender
  ? new HybridNotificationSender(resendEmailSender, smsNotificationSender)
  : smsNotificationSender;
const notificationService = new NotificationService(
  notificationRepository,
  notificationSender,
  logger,
  { deviceStore: deviceRepository, pushSender }
);
const notificationController = new NotificationController(notificationService);

// Inventory module
const inventoryRepository = new InventoryRepository(prisma);
const inventoryService = new InventoryService(
  inventoryRepository,
  cacheRevalidator,
  notificationService,
  auditService
);
const inventoryController = new InventoryController(inventoryService);

// Serviceable pincodes module (Bathinda district allowlist)
const pincodeRepository = new PincodeRepository(prisma);
const pincodeService = new PincodeService(pincodeRepository, auditService);
const pincodeController = new PincodeController(pincodeService);

// User account, addresses, cart & wishlist module
const userRepository = new UserRepository(prisma);
const userService = new UserService(userRepository, pincodeService);
const userController = new UserController(userService);

// Content module (coupons, bundles, banners, settings)
const contentRepository = new ContentRepository(prisma);
const contentService = new ContentService(contentRepository, uploadService, cacheRevalidator);
const contentController = new ContentController(contentService);

// Payments module (Razorpay or DevPaymentProvider in non-production)
const paymentGateway = config.payments.isConfigured
  ? new RazorpayPaymentProvider(
      config.payments.razorpayKeyId,
      config.payments.razorpayKeySecret,
      config.payments.razorpayWebhookSecret
    )
  : new DevPaymentProvider(logger, config.isProduction, {
      keyId: config.payments.razorpayKeyId || undefined,
      keySecret: config.payments.razorpayKeySecret || undefined,
      webhookSecret: config.payments.razorpayWebhookSecret || undefined,
    });
const paymentRepository = new PaymentRepository(prisma);
const paymentService = new PaymentService(
  paymentRepository,
  paymentGateway,
  logger,
  { timeoutMs: config.payments.timeoutMs },
  notificationService
);
const paymentController = new PaymentController(paymentService);

// After-sale module (cancel, exchange, refund, PDF invoice)
const afterSaleRepository = new AfterSaleRepository(prisma);
const afterSaleService = new AfterSaleService(
  afterSaleRepository,
  paymentGateway,
  config.seller,
  notificationService,
  auditService
);
const afterSaleController = new AfterSaleController(afterSaleService);

// Orders & checkout module (with live SSE OrderEventBus)
const orderEventBus = new InMemoryOrderEventBus();
const orderRepository = new OrderRepository(prisma);
const orderService = new OrderService(
  orderRepository,
  contentService,
  userService,
  paymentService,
  notificationService,
  auditService,
  pincodeService,
  afterSaleService,
  config.payments.autoRefundOnReject,
  orderEventBus
);
const orderController = new OrderController(orderService, config.sse.heartbeatMs);

// Dashboard module (IST KPIs)
const dashboardRepository = new DashboardRepository(prisma);
const dashboardService = new DashboardService(dashboardRepository);
const dashboardController = new DashboardController(dashboardService);

// Staff management module (admin-only)
const staffRepository = new StaffRepository(prisma);
const staffService = new StaffService(
  staffRepository,
  emailSender,
  {
    webAppUrl: config.auth.webAppUrl,
    passwordResetTtlMs: config.auth.passwordResetTtlMs,
  },
  auditService
);
const staffController = new StaffController(staffService);

const app = createApp(config, {
  healthController,
  authController,
  authMiddleware,
  uploadController,
  schoolController,
  catalogController,
  inventoryController,
  userController,
  contentController,
  orderController,
  paymentController,
  afterSaleController,
  notificationController,
  dashboardController,
  staffController,
  pincodeController,
  deviceController,
});

const timeoutJob = config.isTest
  ? null
  : startPaymentTimeoutJob(paymentService, config.payments.timeoutIntervalMs, logger);

const notificationWorkerJob = config.isTest
  ? null
  : startNotificationWorkerJob(
      notificationService,
      config.notifications.workerIntervalMs,
      logger
    );

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, 'Vardhman backend server started');
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Shutting down server');
  timeoutJob?.stop();
  notificationWorkerJob?.stop();
  server.close(async () => {
    await disconnectPrisma();
    logger.info('Shutdown complete');
    process.exit(0);
  });

  // Safety timeout in case keep-alive sockets hang
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
