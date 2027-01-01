import { Router, type RequestHandler } from 'express';
import type { HealthController } from '../controllers/HealthController';
import type { AuthController } from '../controllers/AuthController';
import type { UploadController } from '../controllers/UploadController';
import type { SchoolController } from '../controllers/SchoolController';
import type { CatalogController } from '../controllers/CatalogController';
import type { InventoryController } from '../controllers/InventoryController';
import type { UserController } from '../controllers/UserController';
import type { ContentController } from '../controllers/ContentController';
import type { OrderController } from '../controllers/OrderController';
import type { PaymentController } from '../controllers/PaymentController';
import type { AfterSaleController } from '../controllers/AfterSaleController';
import type { NotificationController } from '../controllers/NotificationController';
import type { DashboardController } from '../controllers/DashboardController';
import type { StaffController } from '../controllers/StaffController';
import type { PincodeController } from '../controllers/PincodeController';
import type { DeviceController } from '../controllers/DeviceController';
import { createHealthRoutes } from './healthRoutes';
import { createAuthRoutes } from './authRoutes';
import { createPublicUploadRoutes, createUploadRoutes } from './uploadRoutes';
import { createAdminSchoolRoutes, createPublicSchoolRoutes } from './schoolRoutes';
import { createInventoryRoutes } from './inventoryRoutes';
import { createUserRoutes } from './userRoutes';
import { createAdminContentRoutes, createPublicContentRoutes } from './contentRoutes';
import { createAdminOrderRoutes, createCustomerOrderRoutes } from './orderRoutes';
import { createPaymentRoutes } from './paymentRoutes';
import {
  createAdminAfterSaleRoutes,
  createCustomerAfterSaleRoutes,
} from './afterSaleRoutes';
import {
  createAdminNotificationRoutes,
  createCustomerNotificationRoutes,
} from './notificationRoutes';
import { createDashboardRoutes } from './dashboardRoutes';
import { createAdminStaffRoutes } from './staffRoutes';
import { createAdminPincodeRoutes, createPublicPincodeRoutes } from './pincodeRoutes';
import { createDeviceRoutes } from './deviceRoutes';
import {
  createAdminCategoryRoutes,
  createAdminProductRoutes,
  createPublicCategoryRoutes,
  createPublicProductRoutes,
} from './catalogRoutes';

export interface RouteDependencies {
  healthController: HealthController;
  authController?: AuthController;
  authMiddleware?: RequestHandler;
  uploadController?: UploadController;
  schoolController?: SchoolController;
  catalogController?: CatalogController;
  inventoryController?: InventoryController;
  userController?: UserController;
  contentController?: ContentController;
  orderController?: OrderController;
  paymentController?: PaymentController;
  afterSaleController?: AfterSaleController;
  notificationController?: NotificationController;
  dashboardController?: DashboardController;
  staffController?: StaffController;
  pincodeController?: PincodeController;
  deviceController?: DeviceController;
  enablePhoneOtp?: boolean;
  isTest?: boolean;
}

export function createApiRouter(deps: RouteDependencies): Router {
  const router = Router();
  router.use('/', createHealthRoutes(deps.healthController));

  if (deps.authController && deps.authMiddleware) {
    router.use(
      '/auth',
      createAuthRoutes({
        authController: deps.authController,
        authMiddleware: deps.authMiddleware,
        isTest: Boolean(deps.isTest),
        enablePhoneOtp: deps.enablePhoneOtp,
      })
    );
  }

  if (deps.uploadController && deps.authMiddleware) {
    router.use(
      '/uploads',
      createPublicUploadRoutes(deps.uploadController)
    );
    router.use(
      '/admin/uploads',
      createUploadRoutes({
        uploadController: deps.uploadController,
        authMiddleware: deps.authMiddleware,
        isTest: Boolean(deps.isTest),
      })
    );
  }

  if (deps.schoolController) {
    router.use('/schools', createPublicSchoolRoutes(deps.schoolController));
    if (deps.authMiddleware) {
      router.use(
        '/admin/schools',
        createAdminSchoolRoutes(deps.schoolController, deps.authMiddleware)
      );
    }
  }

  if (deps.catalogController) {
    router.use('/categories', createPublicCategoryRoutes(deps.catalogController));
    router.use('/products', createPublicProductRoutes(deps.catalogController));
    if (deps.authMiddleware) {
      router.use(
        '/admin/categories',
        createAdminCategoryRoutes(deps.catalogController, deps.authMiddleware)
      );
      router.use(
        '/admin/products',
        createAdminProductRoutes(deps.catalogController, deps.authMiddleware)
      );
    }
  }

  if (deps.inventoryController && deps.authMiddleware) {
    router.use(
      '/admin',
      createInventoryRoutes(deps.inventoryController, deps.authMiddleware)
    );
  }

  if (deps.userController && deps.authMiddleware) {
    router.use(
      '/user',
      createUserRoutes(deps.userController, deps.authMiddleware)
    );
  }

  if (deps.contentController) {
    router.use('/', createPublicContentRoutes(deps.contentController));
    if (deps.authMiddleware) {
      router.use(
        '/admin',
        createAdminContentRoutes(deps.contentController, deps.authMiddleware)
      );
    }
  }

  if (deps.orderController && deps.authMiddleware) {
    router.use(
      '/',
      createCustomerOrderRoutes(
        deps.orderController,
        deps.authMiddleware,
        Boolean(deps.isTest)
      )
    );
    router.use(
      '/admin/orders',
      createAdminOrderRoutes(deps.orderController, deps.authMiddleware)
    );
  }

  if (deps.paymentController && deps.authMiddleware) {
    router.use(
      '/payments',
      createPaymentRoutes(
        deps.paymentController,
        deps.authMiddleware,
        Boolean(deps.isTest)
      )
    );
  }

  if (deps.afterSaleController && deps.authMiddleware) {
    router.use(
      '/orders',
      createCustomerAfterSaleRoutes(
        deps.afterSaleController,
        deps.authMiddleware,
        Boolean(deps.isTest)
      )
    );
    router.use(
      '/admin',
      createAdminAfterSaleRoutes(
        deps.afterSaleController,
        deps.authMiddleware,
        Boolean(deps.isTest)
      )
    );
  }

  if (deps.notificationController && deps.authMiddleware) {
    router.use(
      '/user/notifications',
      createCustomerNotificationRoutes(deps.notificationController, deps.authMiddleware)
    );
    router.use(
      '/admin/notifications',
      createAdminNotificationRoutes(deps.notificationController, deps.authMiddleware)
    );
  }

  if (deps.dashboardController && deps.authMiddleware) {
    router.use(
      '/admin/dashboard',
      createDashboardRoutes(deps.dashboardController, deps.authMiddleware)
    );
  }

  if (deps.staffController && deps.authMiddleware) {
    router.use(
      '/admin/staff',
      createAdminStaffRoutes(deps.staffController, deps.authMiddleware)
    );
  }

  if (deps.pincodeController) {
    router.use('/serviceable-pincodes', createPublicPincodeRoutes(deps.pincodeController));
    if (deps.authMiddleware) {
      router.use(
        '/admin/serviceable-pincodes',
        createAdminPincodeRoutes(deps.pincodeController, deps.authMiddleware)
      );
    }
  }

  if (deps.deviceController && deps.authMiddleware) {
    router.use('/devices', createDeviceRoutes(deps.deviceController, deps.authMiddleware));
  }

  return router;
}
