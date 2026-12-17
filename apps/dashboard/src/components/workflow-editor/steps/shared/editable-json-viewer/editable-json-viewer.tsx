import { FILTERED_VALUE, isHiddenValue } from '@novu/shared';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { CustomNodeDefinition, JsonEditor, NodeData, UpdateFunctionProps } from 'json-edit-react';
import JSON5 from 'json5';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilteredValue, type FilteredValues } from '@/components/data-privacy/filtered-value';
import { HiddenValue } from '@/components/data-privacy/hidden-value';
import { getFilteredWord } from '@/components/data-privacy/redaction-note';
import { InlineToast } from '@/components/primitives/inline-toast';
import { cn } from '@/utils/ui';
import { CUSTOM_THEME } from './constants';
import { CustomTextEditor } from './custom-text-editor';
import { JSON_EDITOR_ICONS } from './icons';
import { SingleClickEditableValue } from './single-click-editable-value';
import { EditableJsonViewerProps } from './types';
import { useHideRootNode } from './use-hide-root-node';
import { visibleSchemaErrors } from './visible-schema-errors';

function HiddenValueNode() {
  return <HiddenValue />;
}

/**
 * A value Hide replaced, wherever it sits: the Hidden value chip in its place, its key kept. Matched before the
 * editable nodes, so clicking the chip doesn't edit it; in an editable viewer the edit button still replaces it with a
 * value of the member's own. The copy button copies what's shown, `••••••`.
 */
const HIDDEN_VALUE_NODE: CustomNodeDefinition = {
  condition: ({ value }) => isHiddenValue(value),
  element: HiddenValueNode,
  showOnView: true,
  showOnEdit: false,
};

/** The word the note lists for the value at `path` in the viewer, read from the item's root through `root`. */
function getFilteredWordAt({ note, root }: FilteredValues, path: NodeData['path']): string | undefined {
  return getFilteredWord(note, [root, ...path]);
}

type FilteredValueNodeProps = { nodeData: NodeData; customNodeProps?: { filtered?: FilteredValues } };

function FilteredValueNode({ nodeData, customNodeProps }: FilteredValueNodeProps) {
  const filtered = customNodeProps?.filtered;
  const word = filtered && getFilteredWordAt(filtered, nodeData.path);

  return word ? <FilteredValue word={word} source={filtered.source} /> : null;
}

/**
 * A value Filter replaced, where the item's note lists it: the Filtered value chip in its place, its key kept. Matched
 * before the editable nodes, like the Hidden value.
 */
function createFilteredValueNode(filtered: FilteredValues): CustomNodeDefinition<{ filtered?: FilteredValues }> {
  return {
    condition: ({ value, path }) => value === FILTERED_VALUE && getFilteredWordAt(filtered, path) !== undefined,
    element: FilteredValueNode,
    customNodeProps: { filtered },
    showOnView: true,
    showOnEdit: false,
  };
}

/**
 * EditableJsonViewer - A JSON editor component with optional schema validation
 *
 * Features:
 * - Interactive JSON editing with syntax highlighting
 * - Optional JSON Schema validation using AJV
 * - Real-time validation with error display
 * - Custom node definitions for enhanced editing experience
 *
 * @param value - The JSON data to edit
 * @param onChange - Callback when data changes (only called with valid data if schema provided)
 * @param className - Additional CSS classes
 * @param schema - Optional JSON Schema for validation (JSONSchema7 format)
 * @param isReadOnly - When true, disables all editing functionality
 * @param filtered - Where the values Filter replaced are listed, to draw them as the Filtered value chip
 */
export function EditableJsonViewer({
  value,
  onChange,
  className,
  schema,
  isReadOnly = false,
  filtered,
}: EditableJsonViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const ajvValidator = useMemo(() => {
    if (!schema) return null;

    const ajv = new Ajv({
      allErrors: true,
      verbose: true,
      strict: false, // Allow unknown keywords like "example"
      strictSchema: false, // Allow schema keywords that are not in the spec
    });
    addFormats(ajv);

    try {
      return ajv.compile(schema);
    } catch (error) {
      console.warn('Failed to compile JSON schema:', error);
      return null;
    }
  }, [schema]);

  const validateData = useMemo(
    // biome-ignore lint/suspicious/noExplicitAny: Existing editor data typing is outside this change.
    () => (data: any) => {
      if (!ajvValidator) {
        setValidationErrors([]);
        return true;
      }

      // Ajv sets `errors` whenever the data is invalid; a value Hide hid is never one of them.
      ajvValidator(data);
      const errors = visibleSchemaErrors(ajvValidator.errors, data);

      if (errors.length === 0) {
        setValidationErrors([]);
        return true;
      }

      setValidationErrors(
        errors.map((error) => {
          const path = error.instancePath ? `${error.instancePath}: ` : '';

          return `${path}${error.message}`;
        })
      );
      return false;
    },
    [ajvValidator]
  );

  useEffect(() => {
    if (value !== undefined) {
      validateData(value);
    }
  }, [value, validateData]);

  const handleUpdate = useCallback(
    (updatedData: UpdateFunctionProps) => {
      validateData(updatedData.newData);
      onChange(updatedData.newData);
    },
    [onChange, validateData]
  );

  // biome-ignore lint/suspicious/noExplicitAny: Existing editor error typing is outside this change.
  const handleError = useCallback((errorData: any) => {
    const { error, path } = errorData;
    const pathString = Array.isArray(path) ? path.join('.') : path || '';
    const errorMessage = pathString ? `${pathString}: ${error.message}` : error.message;

    setValidationErrors([errorMessage]);
  }, []);

  useHideRootNode(containerRef, value);

  // Callers pass `filtered` inline, so its fields, not the object, decide when the node definitions are rebuilt.
  const filteredNote = filtered?.note;
  const filteredRoot = filtered?.root;
  const filteredSource = filtered?.source;

  const customNodeDefinitions = useMemo(() => {
    const valueChips =
      filteredRoot !== undefined && filteredSource
        ? [
            createFilteredValueNode({ note: filteredNote, root: filteredRoot, source: filteredSource }),
            HIDDEN_VALUE_NODE,
          ]
        : [HIDDEN_VALUE_NODE];

    // Don't show custom editable components in read-only mode; hidden and filtered values still show as chips
    if (isReadOnly) {
      return valueChips;
    }

    // biome-ignore lint/plugin: Existing custom node typing is outside this change.
    const components: CustomNodeDefinition<Record<string, any>, Record<string, any>>[] = [
      ...valueChips,
      {
        condition: ({ value }) => typeof value === 'string',
        element: SingleClickEditableValue,
        showOnView: true,
        showOnEdit: false,
        customNodeProps: { type: 'string' },
      },
      {
        condition: ({ value }) => typeof value === 'number',
        element: SingleClickEditableValue,
        showOnView: true,
        showOnEdit: false,
        customNodeProps: { type: 'number' },
      },
      {
        condition: ({ value }) => typeof value === 'boolean',
        element: SingleClickEditableValue,
        showOnView: true,
        showOnEdit: false,
        customNodeProps: { type: 'boolean' },
      },
    ];

    return components;
  }, [isReadOnly, filteredNote, filteredRoot, filteredSource]);

  return (
    <div
      ref={containerRef}
      className={cn(
        'border-neutral-alpha-200 bg-background text-foreground-600',
        'mx-0 mt-0 rounded-lg border border-dashed',
        'max-h-[400px] min-h-[100px] overflow-hidden',
        'font-mono text-xs',
        'flex flex-col',
        // The edit buttons only show on hover; keep them visible while one has keyboard focus. Important, because
        // json-edit-react's own unlayered styles win over Tailwind's utilities layer.
        '[&_.jer-edit-buttons:focus-within]:opacity-100!',
        className
      )}
    >
      {validationErrors.length > 0 && (
        <div className="p-1.5 pb-0 shrink-0">
          <InlineToast
            variant="error"
            title={`Payload validation issue${validationErrors.length > 1 ? 's' : ''}`}
            description={
              <ul>
                {validationErrors.map((error, index) => (
                  <li key={index} className="leading-[18px]">
                    - {error}
                  </li>
                ))}
              </ul>
            }
            className="bg-bg-weak border-stroke-soft mb-2"
          />
        </div>
      )}
      <div
        className={cn(
          'flex-1 overflow-auto overflow-x-auto scrollbar-thin',
          'mask-[linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]',
          'mask-size-[100%_100%]',
          'mask-no-repeat'
        )}
      >
        <JsonEditor
          data={value}
          onUpdate={handleUpdate}
          onError={handleError}
          theme={CUSTOM_THEME}
          TextEditor={CustomTextEditor}
          customNodeDefinitions={customNodeDefinitions}
          jsonParse={JSON5.parse}
          jsonStringify={(data) => JSON5.stringify(data, null, 2)}
          icons={JSON_EDITOR_ICONS}
          showErrorMessages={false}
          showStringQuotes={true}
          showCollectionCount={true}
          showArrayIndices={false}
          enableClipboard={true}
          restrictEdit={isReadOnly}
          restrictDelete
          restrictAdd
          rootName={'nv-root-node'}
          defaultValue={undefined}
          restrictTypeSelection
          collapseAnimationTime={100}
        />
      </div>
    </div>
  );
}

export type { EditableJsonViewerProps } from './types';
