import { BadRequestException } from '@nestjs/common';
import type { SchemaObject } from '@nestjs/swagger';
import { Ajv } from 'ajv';
import { objectSchema,uuid } from '../http/contract.js';

const text = (maxLength=200): SchemaObject => ({ type: 'string',minLength: 1,maxLength,pattern: '\\S' });
const country: SchemaObject = { type: 'string',pattern: '^[A-Z]{2}$',description: 'Двухбуквенный код страны. Допуск проверяется отдельно.' };
const date: SchemaObject = { type: 'string',format: 'date' };
const flag: SchemaObject = { type: 'boolean' };
const percent: SchemaObject = { type: 'string', maxLength: 23, pattern: '^(?:100(?:\\.0{1,18})?|(?:0|[1-9][0-9]?)(?:\\.[0-9]{1,18})?)$' };
const list = (items: SchemaObject,maxItems=32): SchemaObject => ({
  type: 'array',items,minItems: 1,maxItems,uniqueItems: true,
});
const partial = (properties: Record<string,SchemaObject>): SchemaObject => ({
  type: 'object',properties,minProperties: 1,additionalProperties: false,
});
const address = partial({ country,region: text(),city: text(),street: text(400),postalCode: text(32),unit: text(80) });
const person = {
  firstName: text(),lastName: text(),birthName: text(),birthDate: date,birthPlace: text(),
  nationalities: list(country),residence: address,
};
const company = {
  legalName: text(400),legalForm: text(),incorporationCountry: country,registeredAddress: address,
  registrationNumber: text(100),
};
const party = {
  partyId: uuid,
  roles: list({ type: 'string',enum: ['director','signatory','representative','beneficial_owner','controller'] },5),
  ...person,
};
const holding = { partyId: uuid,...company };
const ownerLink = {
  ownerId: uuid,
  companyId: { ...uuid,description: 'ID промежуточной компании. Пропустите для самой компании-клиента.' },
  sharePercent: percent,controlDescription: text(1000),
};

export const sections = {
  identity: partial({
    ...person, document: partial({ kind: text(100),number: text(100),issuingCountry: country,expiresOn: date }),
    actsForOwnAccount: flag,pepSelfDeclaration: flag,
  }),
  company: partial({ ...company,claimedStatus: text(200) }),
  tax: objectSchema({ residences: list({
    oneOf: [objectSchema({ country,taxId: text(100) }),objectSchema({ country,missingTaxIdReason: text(1000) })],
  }) }),
  activity: partial({
    purpose: text(1000),occupationOrIndustry: text(),expectedCounterparties: list(text()),
    expectedCountries: list(country),expectedMonthlyCount: { type: 'integer',minimum: 0,maximum: 2147483647 },
    expectedMonthlyVolume: objectSchema({
      amount: { type: 'string',pattern: '^(?:0|[1-9][0-9]{0,29})(?:\\.[0-9]{1,18})?$' },
      currency: { type: 'string',pattern: '^[A-Z]{3}$' },
    }),
    sourceOfFundsDescription: text(1000),
  }),
  ownership: partial({
    people: list(objectSchema(party,Object.keys(person)),64),
    holdingCompanies: list(objectSchema(holding,Object.keys(company)),64),
    interests: list(objectSchema(ownerLink,['companyId','sharePercent','controlDescription']),128),
  }),
} satisfies Record<string,SchemaObject>;

export type Section = keyof typeof sections;
export const sectionNames = Object.keys(sections) as Section[];
export const byKind: Record<'individual' | 'business',Section[]> = {
  individual: ['identity','tax','activity'],
  business: ['company','tax','activity','ownership'],
};

export const sectionChoices = sectionNames.map(section => ({
  section: { type: 'string',enum: [section] } as SchemaObject,values: sections[section],
}));
const ajv = new Ajv({ strict: true,ownProperties: true,allErrors: false });
ajv.addFormat('date',value => {
  if (!/^[1-9][0-9]{3}-\d\d-\d\d$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.valueOf()) && day.toISOString().slice(0,10) === value;
});
ajv.addFormat('uuid',/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
const validators = new Map(sectionNames.map(section => [section,ajv.compile(sections[section])]));

type Payload = Record<string,unknown>;
type Person = { partyId: string; birthDate?: string };

function checkOwnership(values: Payload) {
  const people = (values.people ?? []) as Person[];
  const companies = (values.holdingCompanies ?? []) as { partyId: string }[];
  const links = (values.interests ?? []) as {
    ownerId: string; companyId?: string; sharePercent?: string; controlDescription?: string;
  }[];
  const companyIds = new Set(companies.map(c => c.partyId.toLowerCase()));
  const partyIds = new Set([...people,...companies].map(p => p.partyId.toLowerCase()));
  if (partyIds.size !== people.length+companies.length) throw new BadRequestException();
  const today = new Date().toISOString().slice(0,10);
  if (people.some(p => p.birthDate && p.birthDate>today)) throw new BadRequestException();
  const seen = new Set<string>();
  for (const link of links) {
    const owner = link.ownerId.toLowerCase();
    const target = link.companyId?.toLowerCase();
    const pair = owner + ':' + (target ?? '');
    if (!partyIds.has(owner) || (target && !companyIds.has(target)) || owner === target ||
        (!link.sharePercent && !link.controlDescription) || seen.has(pair)) throw new BadRequestException();
    seen.add(pair);
  }
}

function canonical(value: unknown): unknown {
  if (typeof value === 'string') {
    if (value.includes('\0') || !value.isWellFormed()) throw new BadRequestException();
    return value.trim();
  }
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null) {
    const data = value as Payload;
    return Object.fromEntries(Object.keys(data).sort().map(k => [k,canonical(data[k])]));
  }
  return value;
}

export function parseSection(name: unknown, values: unknown) {
  const section = name as Section;
  const validator = validators.get(section);
  if (!validator || !validator(values)) throw new BadRequestException();
  const data = canonical(values) as Payload;
  if (!validator(data)) throw new BadRequestException();
  if (section === 'identity' && typeof data.birthDate === 'string' &&
      data.birthDate > new Date().toISOString().slice(0,10)) throw new BadRequestException();
  if (section === 'tax') {
    const rows = data.residences as { country: string }[];
    if (new Set(rows.map(r => r.country)).size !== rows.length) throw new BadRequestException();
  }
  if (section === 'ownership') checkOwnership(data);
  return { section,plain: Buffer.from(JSON.stringify(data)) };
}
