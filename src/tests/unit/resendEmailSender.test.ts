import { afterEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import {
  HybridNotificationSender,
  ResendEmailSender,
  escapeHtml,
} from '../../services/resendEmailSender';

const silentLogger = pino({ level: 'silent' });

describe('ResendEmailSender', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('escapes HTML and posts expected payload to Resend REST API', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'em_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const sender = new ResendEmailSender('re_test_key', 'Vardhman <onboarding@resend.dev>', silentLogger);
    await sender.sendOutboundOrderEmail({
      channel: 'email',
      recipient: 'buyer@test.com',
      template: 'order_placed',
      payload: { orderNumber: 'VU-1001<script>', status: 'placed', total: 950 },
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');

    const body = JSON.parse(String(init?.body)) as { html: string; subject: string; to: string[] };
    expect(body.to).toEqual(['buyer@test.com']);
    expect(body.html).toContain('&lt;script&gt;');
    expect(body.html).not.toContain('<script>');
    expect(escapeHtml(`"a"&'b'`)).toBe('&quot;a&quot;&amp;&#39;b&#39;');
  });

  it('throws on non-2xx Resend responses so outbox retries can run', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Domain not verified' }), { status: 403 })
    );

    const sender = new ResendEmailSender('re_test_key', 'onboarding@resend.dev', silentLogger);
    await expect(
      sender.sendPasswordReset('u@test.com', 'https://admin.test/reset?token=abc')
    ).rejects.toThrow('Domain not verified');
  });

  it('routes email to Resend and SMS to fallback sender', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'em_456' }), { status: 200 })
    );
    const smsFallback = { send: vi.fn(async () => undefined) };
    const sender = new ResendEmailSender('re_test_key', 'onboarding@resend.dev', silentLogger);
    const hybrid = new HybridNotificationSender(sender, smsFallback);

    await hybrid.send({ channel: 'email', recipient: 'a@test.com', template: 'order_shipped', payload: { orderNumber: 'VU-2', status: 'shipped' } });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(smsFallback.send).not.toHaveBeenCalled();

    await hybrid.send({ channel: 'sms', recipient: '+919876543210', template: 'order_placed', payload: {} });
    expect(smsFallback.send).toHaveBeenCalledOnce();
  });

  it('formats order_accepted (IST time + phone) and escapes order_rejected reason', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'em_acc' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'em_rej' }), { status: 200 }));

    const sender = new ResendEmailSender('re_test_key', 'onboarding@resend.dev', silentLogger);
    await sender.sendOutboundOrderEmail({
      channel: 'email',
      recipient: 'buyer@test.com',
      template: 'order_accepted',
      payload: {
        orderNumber: 'VU-77',
        status: 'accepted',
        deliveryDateTime: '2026-12-31T11:30:00.000Z',
        adminContactPhone: '+919876500001',
      },
    });
    const accBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { subject: string; text: string };
    expect(accBody.subject).toContain('Order Accepted');
    expect(accBody.text).toContain('IST');
    expect(accBody.text).toContain('+919876500001');

    await sender.sendOutboundOrderEmail({
      channel: 'email',
      recipient: 'buyer@test.com',
      template: 'order_rejected',
      payload: {
        orderNumber: 'VU-78',
        status: 'rejected',
        reason: 'No stock <b>today</b>',
      },
    });
    const rejBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as { subject: string; html: string };
    expect(rejBody.subject).toContain('Order Rejected');
    expect(rejBody.html).toContain('&lt;b&gt;today&lt;/b&gt;');
    expect(rejBody.html).not.toContain('<b>today</b>');
  });
});
