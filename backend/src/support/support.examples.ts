// Synthetic examples for one ticket as seen by the customer and by Customer Support.
// They are rendered in Swagger and checked against the response schemas in tests.

const ticketId = '6f1c2b0e-8a52-4d4e-9b8e-2f7c1d3a9e10';
const clientId = '0b7d4c1a-3e2f-4a9b-8c6d-5e4f3a2b1c0d';
const customerId = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';
const agentId = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';

const base = {
  id: ticketId, clientId, category: 'payments', subject: 'Перевод не зачислен',
  status: 'awaiting_customer', createdAt: '2026-12-14T09:00:00.000Z',
};

const created = {
  id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', audience: 'customer', kind: 'created',
  body: 'Перевод от 12 декабря не отображается в кабинете.', createdAt: '2026-12-14T09:00:00.000Z',
};
const reply = {
  id: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a', audience: 'staff', kind: 'reply',
  body: 'Уточните, пожалуйста, сумму и время перевода.', createdAt: '2026-12-14T10:15:00.000Z',
};
const note = {
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b', audience: 'staff', kind: 'note',
  body: 'Проверить выписку банка-партнёра.', createdAt: '2026-12-14T10:20:00.000Z',
  actorId: agentId, detail: null, noteQueue: 'support',
};
const status = {
  id: '6f7a8b9c-0d1e-4f2a-9b3c-4d5e6f7a8b9c', audience: 'staff', kind: 'status',
  body: 'Ждём ответа клиента', createdAt: '2026-12-14T10:21:00.000Z',
  actorId: agentId, detail: { previousStatus: 'open', status: 'awaiting_customer' }, noteQueue: null,
};

// The customer sees the time of the last public reply, not of the internal note or status change.
export const customerTicketExample = {
  ticket: { ...base, updatedAt: '2026-12-14T10:15:00.000Z' },
  activity: [created, reply],
  nextCursor: null,
};

export const staffTicketExample = {
  ticket: { ...base, updatedAt: '2026-12-14T10:21:00.000Z', queue: 'support', version: 2 },
  activity: [
    { ...created, actorId: customerId, detail: null, noteQueue: null },
    { ...reply, actorId: agentId, detail: null, noteQueue: null },
    note,
    status,
  ],
  nextCursor: null,
};

export const customerTicketsExample = { tickets: [customerTicketExample.ticket], nextCursor: null };
export const staffTicketsExample = { tickets: [staffTicketExample.ticket], nextCursor: null };
