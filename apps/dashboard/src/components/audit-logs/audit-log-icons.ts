import { AuditResourceTypeEnum } from '@novu/shared';
import type { IconType } from 'react-icons';
import {
  RiBankCard2Line,
  RiBracesLine,
  RiBuilding2Line,
  RiCodeSSlashLine,
  RiDashboard3Line,
  RiGlobalLine,
  RiKey2Line,
  RiLayout5Line,
  RiLoginBoxLine,
  RiPlugLine,
  RiRobot2Line,
  RiRouteFill,
  RiServerLine,
  RiStackLine,
  RiTerminalLine,
  RiTranslate2,
  RiUserLine,
  RiWebhookLine,
} from 'react-icons/ri';

const RESOURCE_ICONS: Partial<Record<AuditResourceTypeEnum, IconType>> = {
  [AuditResourceTypeEnum.ACCOUNT]: RiLoginBoxLine,
  [AuditResourceTypeEnum.MEMBER]: RiUserLine,
  [AuditResourceTypeEnum.API_KEY]: RiKey2Line,
  [AuditResourceTypeEnum.CLI_LOGIN]: RiTerminalLine,
  [AuditResourceTypeEnum.WORKFLOW]: RiRouteFill,
  [AuditResourceTypeEnum.STEP_RESOLVER]: RiCodeSSlashLine,
  [AuditResourceTypeEnum.LAYOUT]: RiLayout5Line,
  [AuditResourceTypeEnum.TRANSLATION_GROUP]: RiTranslate2,
  [AuditResourceTypeEnum.TRANSLATION]: RiTranslate2,
  [AuditResourceTypeEnum.ENVIRONMENT]: RiStackLine,
  [AuditResourceTypeEnum.ENVIRONMENT_VARIABLE]: RiBracesLine,
  [AuditResourceTypeEnum.INTEGRATION]: RiPlugLine,
  [AuditResourceTypeEnum.VERCEL_INTEGRATION]: RiPlugLine,
  [AuditResourceTypeEnum.WEBHOOK_ENDPOINT]: RiWebhookLine,
  [AuditResourceTypeEnum.DOMAIN]: RiGlobalLine,
  [AuditResourceTypeEnum.DOMAIN_ROUTE]: RiGlobalLine,
  [AuditResourceTypeEnum.AGENT]: RiRobot2Line,
  [AuditResourceTypeEnum.AGENT_MCP_SERVER]: RiServerLine,
  [AuditResourceTypeEnum.AGENT_INTEGRATION]: RiPlugLine,
  [AuditResourceTypeEnum.BILLING_PLAN]: RiBankCard2Line,
  [AuditResourceTypeEnum.USAGE_LIMIT]: RiDashboard3Line,
  [AuditResourceTypeEnum.ORGANIZATION]: RiBuilding2Line,
};

/** The icon a resource type is drawn with, such as a key for API keys and a route for workflows. */
export function resourceIconFor(type: string): IconType {
  return RESOURCE_ICONS[type as AuditResourceTypeEnum] ?? RiStackLine;
}
