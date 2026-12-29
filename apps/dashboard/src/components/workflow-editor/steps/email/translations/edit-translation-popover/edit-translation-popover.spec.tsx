/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FormProvider, useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/primitives/tooltip';
import { EscapeKeyManagerProvider } from '@/context/escape-key-manager/escape-key-manager';
import { LocalizationResourceEnum } from '@/types/translations';
import { EditTranslationPopover } from './edit-translation-popover';

/** The default language's translation as the API keeps it; a read or a save takes `latencyMs`. */
const api = vi.hoisted(() => {
  const latencyMs = 200;
  const respond = () => new Promise((resolve) => setTimeout(resolve, latencyMs));

  return { content: {} as Record<string, unknown>, respond };
});

vi.mock('@/api/translations', () => ({
  getTranslation: async () => {
    await api.respond();

    return { content: structuredClone(api.content) };
  },
  saveTranslation: async ({ content }: { content: Record<string, unknown> }) => {
    await api.respond();
    api.content = structuredClone(content);

    return { content };
  },
}));
vi.mock('@/context/environment/hooks', () => {
  const currentEnvironment = { _id: 'env' };

  return { useEnvironment: () => ({ currentEnvironment }), requireEnvironment: () => currentEnvironment };
});
vi.mock('@/hooks/use-fetch-organization-settings', () => {
  const data = { data: { defaultLocale: 'en_US' } };

  return { useFetchOrganizationSettings: () => ({ data, isLoading: false }) };
});
vi.mock('@/components/translations/translation-drawer/translation-drawer', () => ({ TranslationDrawer: () => null }));
vi.mock('@/components/primitives/sonner-helpers', () => ({ showErrorToast: () => {}, showSuccessToast: () => {} }));

// Every update goes through act(), so React applies it before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'input[placeholder="Enter translation key"]';
const VALUE = '[data-testid="value"]';

let root: Root | undefined;
let selectKey: (key: string) => void;

/** The editor around the popover: it holds the selected key, and a key replaced in the popover becomes that key. */
function Editor() {
  const [open, setOpen] = useState(true);
  const [key, setKey] = useState('welcome');
  const form = useForm();
  selectKey = setKey;

  return (
    <FormProvider {...form}>
      <EditTranslationPopover
        open={open}
        onOpenChange={setOpen}
        translationKey={key}
        onReplaceKey={setKey}
        onDelete={() => {}}
        position={{ top: 10, left: 10 }}
        variables={[]}
        isAllowedVariable={() => true}
        resourceId="welcome-email"
        resourceType={LocalizationResourceEnum.WORKFLOW}
        translationValueInput={({ value, onChange }) => (
          <textarea data-testid="value" value={value} onChange={(event) => onChange(event.target.value)} />
        )}
      />
    </FormProvider>
  );
}

async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function field(selector: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);

  if (!element) {
    throw new Error(`${selector} is not on the page`);
  }

  return element;
}

async function type(selector: string, value: string) {
  const element = field(selector);

  await act(async () => {
    // React listens to the element's own setter, so the value is set through the prototype's.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function addTranslationKey() {
  const button = [...document.querySelectorAll('button')].find((element) =>
    element.textContent?.includes('Add translation key')
  );

  if (!button) {
    throw new Error('"Add translation key" is not on the page');
  }

  await act(async () => button.click());
  await pass(5000);
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  api.content = { welcome: 'Welcome!', goodbye: 'See you soon' };
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root?.render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <EscapeKeyManagerProvider>
            <Editor />
          </EscapeKeyManagerProvider>
        </TooltipProvider>
      </QueryClientProvider>
    )
  );
  await pass(500);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the translation popover', () => {
  // Autosave replaces the key 500 ms after the last keystroke, and its own save lands some time after that.
  it.each([0, 300, 499, 500, 600, 800, 1200])(
    'saves the typed value of a new key when "Add translation key" is clicked %i ms after typing',
    async (ms) => {
      await type(KEY, 'greeting');
      await type(VALUE, 'Hello');
      await pass(ms);

      expect(field(VALUE).value).toBe('Hello');

      const isAddOffered = document.body.textContent?.includes('Add translation key');
      await (isAddOffered ? addTranslationKey() : pass(5000));

      expect(api.content).toEqual({ welcome: 'Welcome!', goodbye: 'See you soon', greeting: 'Hello' });
    }
  );

  it('keeps the value for a new key that the key was changed to after the value was saved', async () => {
    await type(VALUE, 'Hello');
    await pass(3000);
    await type(KEY, 'greeting');
    await pass(3000);

    expect(field(VALUE).value).toBe('Hello');
    await addTranslationKey();

    expect(api.content.greeting).toBe('Hello');
  });

  it('starts a new key with its name in brackets when no value was typed', async () => {
    await type(KEY, 'greeting');
    await pass(1000);
    await addTranslationKey();

    expect(api.content.greeting).toBe('[greeting]');
  });

  it("shows the stored value of an existing key the key was changed to, not the last key's", async () => {
    await type(VALUE, 'Hello');
    await pass(3000);
    await type(KEY, 'goodbye');
    await pass(3000);

    expect(field(VALUE).value).toBe('See you soon');
    expect(api.content).toEqual({ welcome: 'Hello', goodbye: 'See you soon' });
  });

  it("shows another key's own value when that key is opened", async () => {
    await type(VALUE, 'Hello');
    await pass(3000);
    await act(async () => selectKey('goodbye'));
    await pass(3000);

    expect(field(KEY).value).toBe('goodbye');
    expect(field(VALUE).value).toBe('See you soon');
    expect(api.content).toEqual({ welcome: 'Hello', goodbye: 'See you soon' });
  });
});
