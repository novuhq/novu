import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FeatureFlagsKeysEnum } from '@novu/shared';
import Handlebars from 'handlebars';
import { FeatureFlagsService } from '../../services/feature-flags';
import { CompileTemplateCommand, CompileTemplateContext } from './compile-template.command';
import { CompileTemplate, HandlebarsDisabledException } from './compile-template.usecase';

const ORGANIZATION_ID = '65a1b2c3d4e5f60718293a4b';
const CONTEXT: CompileTemplateContext = { organizationId: ORGANIZATION_ID, source: 'runtime' };

describe('Compile Template', () => {
  let useCase: CompileTemplate;
  let getFlag: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getFlag = vi.fn().mockResolvedValue(false);
    const moduleRef = await Test.createTestingModule({
      imports: [],
      providers: [CompileTemplate, { provide: FeatureFlagsService, useValue: { getFlag } }],
    }).compile();

    useCase = moduleRef.get<CompileTemplate>(CompileTemplate);
  });

  describe('Handlebars gate', () => {
    it('refuses to render when the runtime flag is on, before parsing the template', async () => {
      getFlag.mockResolvedValue(true);

      await expect(useCase.execute({ context: CONTEXT, template: '{{#if}}', data: {} })).rejects.toThrow(
        HandlebarsDisabledException
      );
      expect(getFlag).toHaveBeenCalledWith({
        key: FeatureFlagsKeysEnum.IS_V1_CONTENT_TEMPLATES_RUNTIME_DISABLED,
        defaultValue: false,
        organization: {
          _id: ORGANIZATION_ID,
          createdAt: new Date(0x65a1b2c3 * 1000).toISOString(),
        },
      });
    });

    it('reads the preview flag for preview renders', async () => {
      getFlag.mockResolvedValue(true);

      await expect(
        useCase.execute({ context: { ...CONTEXT, source: 'preview' }, template: 'Hi', data: {} })
      ).rejects.toThrow('Legacy (v1) template previews are disabled for this organization');
      expect(getFlag.mock.calls[0][0].key).toEqual(FeatureFlagsKeysEnum.IS_V1_CONTENT_TEMPLATES_PREVIEW_DISABLED);
    });

    it('renders when the flag is off', async () => {
      await expect(
        useCase.execute({ context: CONTEXT, template: 'Hi {{name}}', data: { name: 'A' } })
      ).resolves.toEqual('Hi A');
    });

    it('refuses a render without an organization', async () => {
      await expect(useCase.execute({ template: 'Hi', data: {} } as unknown as CompileTemplateCommand)).rejects.toThrow(
        BadRequestException
      );
      expect(getFlag).not.toHaveBeenCalled();
    });
  });

  it('should render custom html', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        branding: {
          color: '#e7e7e7e9',
        },
        name: 'Test Name',
      },
      template: '<div>{{name}}</div>',
    });

    expect(result).toEqual('<div>Test Name</div>');
  });

  it('should render pluralisation in html', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        branding: {
          color: '#e7e7e7e9',
        },
        dog_count: 1,
        sausage_count: 2,
      },
      template:
        '<div>{{dog_count}} {{pluralize dog_count "dog" "dogs"}} and {{sausage_count}} {{pluralize sausage_count "sausage" "sausages"}} for {{pluralize dog_count "him" "them"}}</div>',
    });

    expect(result).toEqual('<div>1 dog and 2 sausages for him</div>');
  });

  it('should render unique values of array', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        names: [{ name: 'dog' }, { name: 'cat' }, { name: 'dog' }],
      },
      template: '<div>{{#each (unique names "name")}}{{this}}-{{/each}}</div>',
    });

    expect(result).toEqual('<div>dog-cat-</div>');
  });

  it('should render groupBy values of array', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        names: [
          {
            name: 'Name 1',
            age: '30',
          },
          {
            name: 'Name 2',
            age: '31',
          },
          {
            name: 'Name 1',
            age: '32',
          },
        ],
      },
      template: '{{#each (groupBy names "name")}}<h1>{{key}}</h1>{{#each items}}{{age}}-{{/each}}{{/each}}',
    });

    expect(result).toEqual('<h1>Name 1</h1>30-32-<h1>Name 2</h1>31-');
  });

  it('should render sortBy values of array', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        people: [
          {
            name: 'a75',
            item1: false,
            item2: false,
            id: 1,
            updated_at: '2023-01-01T06:25:24Z',
          },
          {
            name: 'z32',
            item1: true,
            item2: false,
            id: 3,
            updated_at: '2023-01-09T11:25:13Z',
          },
          {
            name: 'e77',
            item1: false,
            item2: false,
            id: 2,
            updated_at: '2023-01-05T04:13:24Z',
          },
        ],
      },
      template: `{{#each (sortBy people 'updated_at')}}{{name}} - {{id}}{{/each}}`,
    });

    expect(result).toEqual('a75 - 1e77 - 2z32 - 3');
  });

  it('should allow the user to specify handlebars helpers', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        branding: {
          color: '#e7e7e7e9',
        },
        message: 'hello world',
        messageTwo: 'hEllo world',
      },
      template: '<div>{{titlecase message}} and {{lowercase messageTwo}} and {{uppercase message}}</div>',
    });

    expect(result).toEqual('<div>Hello World and hello world and HELLO WORLD</div>');
  });

  it('should allow apostrophes to be in data', async () => {
    const result = await useCase.execute({
      context: CONTEXT,
      data: {
        message: "hello' world",
      },
      template: '<div>{{message}}</div>',
    });

    expect(result).toEqual("<div>hello' world</div>");
  });

  describe('Date Formation', () => {
    it('should allow user to format the date', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: {
          date: '2020-01-01',
        },
        template: "<div>{{dateFormat date 'EEEE, MMMM Do yyyy'}}</div>",
      });
      expect(result).toEqual('<div>Wednesday, January 1st 2020</div>');
    });

    it('should not fail and return same date for invalid date', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: {
          date: 'ABCD',
        },
        template: "<div>{{dateFormat date 'EEEE, MMMM Do yyyy'}}</div>",
      });
      expect(result).toEqual('<div>ABCD</div>');
    });
  });

  describe('Number formating', () => {
    it('should format number', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { number: 1000000000 },
        template: '<div>{{numberFormat number decimalSep="," decimalLength="2" thousandsSep="|"}}</div>',
      });

      expect(result).toEqual('<div>1|000|000|000,00</div>');
    });

    it('should not fail and return passed value', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { number: 'Not a number' },
        template: '<div>{{numberFormat number decimalSep="," decimalLength="2" thousandsSep="|"}}</div>',
      });

      expect(result).toEqual('<div>Not a number</div>');
    });
  });

  describe('gt helper', () => {
    const template = `{{#gt steps 5 }}<span>gt block</span>{{else}}<span>else block</span>{{/gt}}`;
    it('shoud render gt block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 6 },
        template,
      });

      expect(result).toEqual('<span>gt block</span>');
    });

    it('shoud render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 5 },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });
  });

  describe('gte helper', () => {
    const template = `{{#gte steps 5 }}<span>gte block</span>{{else}}<span>else block</span>{{/gte}}`;
    it('shoud render gte block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 5 },
        template,
      });

      expect(result).toEqual('<span>gte block</span>');
    });

    it('shoud render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 4 },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });
  });

  describe('lt helper', () => {
    const template = `{{#lt steps 5 }}<span>lt block</span>{{else}}<span>else block</span>{{/lt}}`;
    it('shoud render lt block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 4 },
        template,
      });

      expect(result).toEqual('<span>lt block</span>');
    });

    it('shoud render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 5 },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });
  });

  describe('lte helper', () => {
    const template = `{{#lte steps 5 }}<span>lte block</span>{{else}}<span>else block</span>{{/lte}}`;
    it('shoud render lte block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 5 },
        template,
      });

      expect(result).toEqual('<span>lte block</span>');
    });

    it('shoud render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 6 },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });
  });

  describe('eq helper', () => {
    const template = `{{#eq steps 5 }}<span>eq block</span>{{else}}<span>else block</span>{{/eq}}`;
    it('shoud render eq block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 5 },
        template,
      });

      expect(result).toEqual('<span>eq block</span>');
    });

    it('shoud use strict check and render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: '5' },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });

    it('shoud render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 6 },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });
  });

  describe('ne helper', () => {
    const template = `{{#ne steps 5 }}<span>ne block</span>{{else}}<span>else block</span>{{/ne}}`;
    it('shoud render ne block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 6 },
        template,
      });

      expect(result).toEqual('<span>ne block</span>');
    });

    it('shoud use strict check and render ne block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: '5' },
        template,
      });

      expect(result).toEqual('<span>ne block</span>');
    });

    it('shoud render alternative block', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { steps: 5 },
        template,
      });

      expect(result).toEqual('<span>else block</span>');
    });
  });

  describe('non-string templates', () => {
    const astTemplate = JSON.parse(JSON.stringify(Handlebars.parse('<div>{{name}}</div>')));

    it('should refuse to compile a pre-parsed Handlebars AST', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: { name: 'Test Name' },
          template: astTemplate as unknown as string,
        })
      ).rejects.toThrow(new BadRequestException('Template content must be a string'));
    });

    it('should refuse to compile an array', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: {},
          template: [{ type: 'text', content: 'hi' }] as unknown as string,
        })
      ).rejects.toThrow(BadRequestException);
    });

    it('should render an empty string for missing templates', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: {},
        template: undefined as unknown as string,
      });

      expect(result).toEqual('');
    });
  });

  describe('log helper', () => {
    it('should refuse templates that write data to the process output', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: { email: 'a@b.c' },
          template: '{{log email level="error"}}',
        })
      ).rejects.toThrow('unknown helper log');
    });
  });

  describe('partials', () => {
    it('should refuse inline partials', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: { next: { next: {} } },
          template: '{{#*inline "p"}}{{#with next}}{{> p}}{{> p}}{{/with}}{{/inline}}{{> p}}',
        })
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('loop limits', () => {
    const items = (count: number) => Array.from({ length: count }, (_, index) => index);

    it('should still render nested loops, block params and else blocks', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: { rows: [{ cells: ['a', 'b'] }, { cells: [] }] },
        template: '{{#each rows as |row r|}}{{r}}:{{#each row.cells}}{{@index}}{{this}}{{else}}none{{/each}};{{/each}}',
      });

      expect(result).toEqual('0:0a1b;1:none;');
    });

    it('should stop a render that runs too many iterations', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: { a: items(400) },
          template: '{{#each a}}{{#each @root.a}}{{/each}}{{/each}}',
        })
      ).rejects.toThrow('loop iterations');
    });

    it('should keep the built-in error for an each block without a list', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: {},
          template: '{{#each}}x{{/each}}',
        })
      ).rejects.toThrow('Must pass iterator to #each');
    });

    it('should count implicit array blocks against the same limit', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: { a: items(400) },
          template: '{{#a}}{{#@root.a}}{{/@root.a}}{{/a}}',
        })
      ).rejects.toThrow('loop iterations');
    });

    it('should stop a render whose loops produce too much output', async () => {
      await expect(
        useCase.execute({
          context: CONTEXT,
          data: { a: items(11), big: 'x'.repeat(1_000_000) },
          template: '{{#each a}}{{@root.big}}{{/each}}',
        })
      ).rejects.toThrow('characters of output');
    });
  });

  describe('groupBy with inherited property names as values', () => {
    it('should group values named like Object.prototype properties', async () => {
      const result = await useCase.execute({
        context: CONTEXT,
        data: {
          items: [{ type: 'constructor' }, { type: '__proto__' }, { type: 'toString' }, { type: 'constructor' }],
        },
        template: '{{#each (groupBy items "type")}}{{key}}={{items.length}};{{/each}}',
      });

      expect(result).toEqual('constructor=2;__proto__=1;toString=1;');
    });
  });
});
