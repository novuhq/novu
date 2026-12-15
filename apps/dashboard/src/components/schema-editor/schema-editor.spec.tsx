/**
 * @vitest-environment jsdom
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { useFieldArray, useForm } from 'react-hook-form';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/primitives/tooltip';
import { SchemaEditor } from './schema-editor';
import type { PropertyListItem, SchemaEditorFormValues } from './utils/validation-schema';

const dataPrivacy = vi.hoisted(() => ({ gateReads: 0, canChange: true }));

vi.mock('@/components/workflow-editor/workflow-provider', () => ({ useWorkflow: () => ({ workflow: undefined }) }));
vi.mock('@/hooks/use-data-privacy-gate', async () => {
  const { resolveDataPrivacySettings } = await import('@novu/shared');
  const settings = resolveDataPrivacySettings({ filter: { enabled: true }, sensitiveFields: ['otp', 'token'] });

  return {
    useDataPrivacyGate: () => {
      dataPrivacy.gateReads += 1;

      return { state: 'open', settings };
    },
    useCanChangeDataPrivacy: () => dataPrivacy.canChange,
  };
});

function property(index: number, keyName: string, definition: PropertyListItem['definition']): PropertyListItem {
  return { id: `00000000-0000-4000-8000-00000000000${index}`, keyName, definition, isRequired: false };
}

// `otpCode` matches by its own name, `name` doesn't match, and `value` sits inside `token`, which matches.
const PROPERTIES = [
  property(1, 'otpCode', { type: 'string' }),
  property(2, 'name', { type: 'string' }),
  property(3, 'token', { type: 'object', propertyList: [property(4, 'value', { type: 'string' })] }),
];

function Editor() {
  const methods = useForm<SchemaEditorFormValues>({ defaultValues: { propertyList: PROPERTIES } });
  const { fields } = useFieldArray({ control: methods.control, name: 'propertyList', keyName: 'fieldId' });

  return (
    <SchemaEditor
      control={methods.control}
      fields={fields}
      formState={{ isValid: true }}
      addProperty={() => {}}
      removeProperty={() => {}}
      methods={methods}
    />
  );
}

function render(): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <TooltipProvider>
        <Editor />
      </TooltipProvider>
    </MemoryRouter>
  );
}

const countNudges = (html: string) => html.match(/Sensitive in Production/g)?.length ?? 0;
const countMarkers = (html: string) => html.match(/aria-label="Sensitive field"/g)?.length ?? 0;

describe('SchemaEditor sensitive fields', () => {
  beforeEach(() => {
    dataPrivacy.gateReads = 0;
    dataPrivacy.canChange = true;
  });

  it('resolves Data privacy once for the whole schema, not once per property', () => {
    render();

    expect(dataPrivacy.gateReads).toBe(1);
  });

  it('flags a property that matches and one inside a parent that matches, and no other', () => {
    const html = render();

    expect(countNudges(html)).toBe(3);
    expect(countMarkers(html)).toBe(3);
    expect(html).toMatch(/Matches <code class="[^"]*">otp<\/code>/);
    expect(html).toMatch(/Inside <code class="[^"]*">token<\/code>/);
  });

  it('links to Settings only for members who can change the list', () => {
    expect(render()).toContain('>Settings<');

    dataPrivacy.canChange = false;
    const html = render();

    expect(countNudges(html)).toBe(3);
    expect(html).not.toContain('>Settings<');
  });
});
