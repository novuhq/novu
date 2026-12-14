/**
 * @vitest-environment jsdom
 */
/// <reference types="node" />
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { INBOX_IDENTITY, type InboxAuth } from '@/utils/subscriber-token-setup';
import { getAngularPromptString } from './angular-prompt';

/** The Angular app sits in the dashboard folder, so `@novu/js` resolves to the workspace package's built types. */
const APP = resolve(__dirname, '../../../../../angular-app');
const ROOT = `${APP}/src/app`;

/** What the prompt's code imports besides @novu/js, which compiles against its real types. */
const STUBS: Record<string, string> = {
  [`${APP}/node_modules/@angular/core/index.d.ts`]: `
    export declare function Injectable(options?: object): ClassDecorator;
    export declare function Component(options: object): ClassDecorator;
    export interface OnInit { ngOnInit(): void; }`,
  [`${ROOT}/environments/environment.ts`]: `
    export const environment = { novuAppIdentifier: 'app', novuSubscriberId: 'subscriber' };`,
};

function codeBlocks(prompt: string): string[] {
  return [...prompt.matchAll(/```typescript\n([\s\S]*?)```/g)].map(([, code]) => code);
}

/** Compiles the prompt's service and component as an Angular app would, and returns the type errors. */
function typeErrors(prompt: string): string[] {
  const service = codeBlocks(prompt).find((code) => code.includes('export class NovuService'));
  const component = codeBlocks(prompt).find((code) => code.includes('export class NotificationCenterComponent'));
  const files: Record<string, string> = {
    ...STUBS,
    [`${ROOT}/services/novu.service.ts`]: service ?? '',
    [`${ROOT}/notification-center/notification-center.component.ts`]: component ?? '',
  };
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    strict: true,
    experimentalDecorators: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  host.fileExists = (fileName) => fileName in files || ts.sys.fileExists(fileName);
  host.directoryExists = (directory) =>
    Object.keys(files).some((fileName) => fileName.startsWith(`${directory}/`)) || ts.sys.directoryExists(directory);
  host.readFile = (fileName) => files[fileName] ?? readFile(fileName);
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (fileName, languageVersion, ...rest) =>
    fileName in files
      ? ts.createSourceFile(fileName, files[fileName], languageVersion)
      : getSourceFile(fileName, languageVersion, ...rest);

  const roots = [`${ROOT}/services/novu.service.ts`, `${ROOT}/notification-center/notification-center.component.ts`];
  const program = ts.createProgram(roots, options, host);

  return [
    ...(service ? [] : ['no NovuService block']),
    ...(component ? [] : ['no NotificationCenterComponent block']),
    ...ts.getPreEmitDiagnostics(program).map((diagnostic) => {
      const where = diagnostic.file?.fileName.replace(`${APP}/`, '') ?? '';

      return `${where}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
    }),
  ];
}

describe('the Angular AI prompt', () => {
  it.each<InboxAuth>(['token', 'hash'])('gives code that compiles against @novu/js (%s)', (auth) => {
    const prompt = getAngularPromptString({
      applicationIdentifier: 'app_1',
      subscriberId: 'sub_1',
      identity: INBOX_IDENTITY[auth].guide,
    });

    expect(typeErrors(prompt)).toEqual([]);
  });

  it('signs in through the token route with tokenEndpoint when subscriber tokens are enabled', () => {
    const prompt = getAngularPromptString({
      applicationIdentifier: 'app_1',
      subscriberId: 'sub_1',
      identity: INBOX_IDENTITY.token.guide,
    });

    expect(codeBlocks(prompt).join('\n')).toMatch(/tokenEndpoint: '\/api\/novu-token'/);
  });
});
