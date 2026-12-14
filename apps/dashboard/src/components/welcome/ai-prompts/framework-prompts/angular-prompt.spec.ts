/**
 * @vitest-environment jsdom
 */
/// <reference types="node" />
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { INBOX_IDENTITY, type InboxAuth } from '@/utils/subscriber-token-setup';
import { getAngularPromptString } from './angular-prompt';

const ANGULAR_APP_DIR = resolve(__dirname, '../../../../../angular-app');
const ANGULAR_SRC_DIR = `${ANGULAR_APP_DIR}/src/app`;

const ANGULAR_IMPORT_STUBS: Record<string, string> = {
  [`${ANGULAR_APP_DIR}/node_modules/@angular/core/index.d.ts`]: `
    export declare function Injectable(options?: object): ClassDecorator;
    export declare function Component(options: object): ClassDecorator;
    export interface OnInit { ngOnInit(): void; }`,
  [`${ANGULAR_SRC_DIR}/environments/environment.ts`]: `
    export const environment = { novuAppIdentifier: 'app', novuSubscriberId: 'subscriber' };`,
};

function codeBlocks(prompt: string): string[] {
  return [...prompt.matchAll(/```typescript\n([\s\S]*?)```/g)].map(([, code]) => code);
}

function typeErrors(prompt: string): string[] {
  const service = codeBlocks(prompt).find((code) => code.includes('export class NovuService'));
  const component = codeBlocks(prompt).find((code) => code.includes('export class NotificationCenterComponent'));
  const files: Record<string, string> = {
    ...ANGULAR_IMPORT_STUBS,
    [`${ANGULAR_SRC_DIR}/services/novu.service.ts`]: service ?? '',
    [`${ANGULAR_SRC_DIR}/notification-center/notification-center.component.ts`]: component ?? '',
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

  const roots = [
    `${ANGULAR_SRC_DIR}/services/novu.service.ts`,
    `${ANGULAR_SRC_DIR}/notification-center/notification-center.component.ts`,
  ];
  const program = ts.createProgram(roots, options, host);

  return [
    ...(service ? [] : ['no NovuService block']),
    ...(component ? [] : ['no NotificationCenterComponent block']),
    ...ts.getPreEmitDiagnostics(program).map((diagnostic) => {
      const where = diagnostic.file?.fileName.replace(`${ANGULAR_APP_DIR}/`, '') ?? '';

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
