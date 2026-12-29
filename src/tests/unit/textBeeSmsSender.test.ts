import { afterEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { TextBeeSmsSender } from '../../services/textBeeSmsSender';

const silentLogger = pino({ level: 'silent' });

describe('TextBeeSmsSender', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends OTP via TextBee gateway with x-api-key and optional deviceId', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { success: true, smsBatchId: 'batch_123' } }), { status: 200 })
    );

    const sender = new TextBeeSmsSender('tb_key_1', silentLogger, 'dev_99');
    await sender.sendOtp('+918427259256', '482910');

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.textbee.dev/api/v1/gateway/send-sms');
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('tb_key_1');

    const body = JSON.parse(String(init?.body)) as { recipients: string[]; message: string; deviceId?: string };
    expect(body.recipients).toEqual(['+918427259256']);
    expect(body.deviceId).toBe('dev_99');
    expect(body.message).toContain('482910');
  });

  it('throws on non-2xx responses so outbox retries engage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'No active device found' }), { status: 400 })
    );

    const sender = new TextBeeSmsSender('tb_key_1', silentLogger);
    await expect(
      sender.send({ channel: 'sms', recipient: '+918427259256', template: 'order_placed', payload: { orderNumber: 'VU-1', total: 500 } })
    ).rejects.toThrow('No active device found');
  });

  it('formats order_accepted and order_rejected SMS templates with IST delivery time and reason', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { success: true } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { success: true } }), { status: 200 }));

    const sender = new TextBeeSmsSender('tb_key_1', silentLogger);
    await sender.send({
      channel: 'sms',
      recipient: '+918427259256',
      template: 'order_accepted',
      payload: { orderNumber: 'VU-9', deliveryDateTime: '2026-12-31T11:30:00.000Z', adminContactPhone: '+919876500001' },
    });
    const accBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { message: string };
    expect(accBody.message).toContain('accepted');
    expect(accBody.message).toContain('IST');
    expect(accBody.message).toContain('+919876500001');

    await sender.send({
      channel: 'sms',
      recipient: '+918427259256',
      template: 'order_rejected',
      payload: { orderNumber: 'VU-10', reason: 'Size unavailable' },
    });
    const rejBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as { message: string };
    expect(rejBody.message).toContain('rejected');
    expect(rejBody.message).toContain('Size unavailable');
  });
});
