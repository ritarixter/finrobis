import { BadRequestException, applyDecorators } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { timestamp } from './contract.js';

export const ApiPeriod = () => applyDecorators(
  ApiQuery({ name: 'from', required: false, schema: timestamp, description: 'Начало включительно, UTC. Пример 2026-12-01T00:00:00Z' }),
  ApiQuery({ name: 'to', required: false, schema: timestamp, description: 'Конец периода без включения, UTC. Пример 2027-01-01T00:00:00Z' }),
);

function instant(value?: string) {
  if (value === undefined) return null;
  if (!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) {
    throw new BadRequestException();
  }
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new BadRequestException();
  }
  return date;
}

export function period(from?: string, to?: string) {
  const start = instant(from);
  const end = instant(to);
  if (start && end && start >= end) throw new BadRequestException();
  return { start, end };
}

export type Period = ReturnType<typeof period>;
