import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthModule } from '../auth/auth.module.js';
import { bodyRecord, SessionAudience, SessionGuard } from '../auth/auth.http.js';
import type { SessionRequest } from '../auth/auth.http.js';
import { commandActor, commandKey, keyHeader } from '../commands.js';
import { objectSchema,timestamp,uuid } from '../http/contract.js';
import { InfrastructureModule } from '../infrastructure.js';
import { DraftsService } from './drafts.service.js';
import { sectionChoices,sectionNames } from './sections.js';

const section = { type: 'string',enum: sectionNames };
const revision = { type: 'integer',minimum: 1 };

@ApiTags('Onboarding drafts')
@ApiBearerAuth()
@SessionAudience('customer')
@UseGuards(SessionGuard)
@Controller('customer/clients/:clientId/onboarding/draft')
export class DraftsController {
  constructor(@Inject(DraftsService) private readonly drafts: DraftsService) {}

  @Get()
  @ApiOperation({ summary: 'Мой черновик анкеты',
    description: 'Только действующий представитель клиента на этапе onboarding. Видны последние сохранённые разделы текущей связи. Для нового раздела используйте revision 0.' })
  @ApiOkResponse({ schema: objectSchema({
    kind: { type: 'string',enum: ['individual','business'] },allowedSections: { type: 'array',items: section },
    sections: { type: 'array',maxItems: 4,items: { oneOf: sectionChoices.map(choice =>
      objectSchema({ ...choice,revision,savedAt: timestamp })) } },
  }) })
  read(@Req() req: SessionRequest, @Param('clientId',ParseUUIDPipe) id: string) {
    return this.drafts.read(commandActor(req),id.toLowerCase());
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Сохранить один раздел анкеты целиком',
    description: 'Передайте все поля раздела, которые нужно оставить. Остальные разделы сохранятся. Физлицо заполняет identity, компания — company и ownership. Для обоих доступны activity и tax. Доли и суммы передаются строками. При 409 перечитайте черновик. Сохранение не означает проверку или активацию.' })
  @ApiHeader(keyHeader)
  @ApiBody({ schema: { oneOf: sectionChoices.map(choice => objectSchema({
      ...choice,revision: { type: 'integer',minimum: 0,maximum: 2147483646 },
    })) },examples: {
      individual: { value: { section: 'identity',revision: 0,values: { firstName: 'Пример',lastName: 'Тестов',birthDate: '1990-01-01' } } },
      company: { value: { section: 'company',revision: 0,values: { legalName: 'Test Company',incorporationCountry: 'CH' } } },
      activity: { value: { section: 'activity',revision: 0,values: { expectedMonthlyVolume: { amount: '1500.00',currency: 'EUR' } } } },
    } })
  @ApiOkResponse({ schema: objectSchema({ revisionId: uuid,section,revision,savedAt: timestamp }) })
  save(@Req() req: SessionRequest, @Param('clientId',ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: unknown,@Body() input: unknown) {
    const body = bodyRecord(input,['section','revision','values']);
    const expected = body.revision;
    if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0 || expected >= 2147483647) {
      throw new BadRequestException();
    }
    return this.drafts.save(commandActor(req),id.toLowerCase(),commandKey(key),body.section,expected,body.values);
  }
}

@Module({ imports: [InfrastructureModule,AuthModule],controllers: [DraftsController],providers: [DraftsService] })
export class OnboardingModule {}
