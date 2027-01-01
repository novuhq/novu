import { ApiServiceLevelEnum, DATA_PRIVACY_PAYLOAD_MODES, UsageAlertRecipientsEnum } from '@novu/shared';
import mongoose, { Schema } from 'mongoose';

import { schemaOptions } from '../schema-default.options';
import { OrganizationDBModel, PartnerTypeEnum } from './organization.entity';

const usageLimitsSchema = new Schema(
  {
    workflowRuns: {
      type: new Schema(
        {
          onDemandLimit: Schema.Types.Number,
        },
        { _id: false }
      ),
      required: false,
    },
    pauseAtLimit: Schema.Types.Boolean,
    alerts: {
      type: new Schema(
        {
          enabled: Schema.Types.Boolean,
          sendTo: { type: Schema.Types.String, enum: UsageAlertRecipientsEnum },
        },
        { _id: false }
      ),
      required: false,
    },
  },
  { _id: false }
);

const organizationSchema = new Schema<OrganizationDBModel>(
  {
    name: Schema.Types.String,
    logo: Schema.Types.String,
    apiServiceLevel: {
      type: Schema.Types.String,
      enum: ApiServiceLevelEnum,
      default: ApiServiceLevelEnum.FREE,
    },
    isTrial: {
      type: Schema.Types.Boolean,
      default: false,
    },
    branding: {
      fontColor: Schema.Types.String,
      contentBackground: Schema.Types.String,
      fontFamily: Schema.Types.String,
      logo: Schema.Types.String,
      color: Schema.Types.String,
      direction: Schema.Types.String,
    },
    partnerConfigurations: {
      type: [
        {
          accessToken: Schema.Types.String,
          configurationId: Schema.Types.String,
          teamId: Schema.Types.String,
          projectIds: [Schema.Types.String],
          partnerType: {
            type: Schema.Types.String,
            enum: PartnerTypeEnum,
          },
        },
      ],
      select: false,
    },
    defaultLocale: Schema.Types.String,
    targetLocales: [Schema.Types.String],
    domain: Schema.Types.String,
    language: [Schema.Types.String],
    removeNovuBranding: Schema.Types.Boolean,
    productUseCases: {
      delay: {
        type: Schema.Types.Boolean,
        default: false,
      },
      translation: {
        type: Schema.Types.Boolean,
        default: false,
      },
      digest: {
        type: Schema.Types.Boolean,
        default: false,
      },
      multi_channel: {
        type: Schema.Types.Boolean,
        default: false,
      },
      in_app: {
        type: Schema.Types.Boolean,
        default: false,
      },
      agents: {
        type: Schema.Types.Boolean,
        default: false,
      },
    },
    externalId: Schema.Types.String,
    stripeCustomerId: Schema.Types.String,
    brandEnrichment: {
      type: {
        industry: [
          {
            industry: Schema.Types.String,
            subindustry: Schema.Types.String,
          },
        ],
        companyTitle: Schema.Types.String,
        companyDescription: Schema.Types.String,
        logos: [
          {
            url: Schema.Types.String,
            type: { type: Schema.Types.String, enum: ['icon', 'logo'] },
            mode: { type: Schema.Types.String, enum: ['light', 'dark', 'has_opaque_background'] },
          },
        ],
        colors: [
          {
            hex: Schema.Types.String,
            name: Schema.Types.String,
          },
        ],
        enrichedAt: Schema.Types.String,
        status: {
          type: Schema.Types.String,
          enum: ['pending', 'completed', 'failed', 'not_available'],
          required: true,
        },
      },
      required: false,
    },
    onboardingWorkflowsStatus: {
      type: Schema.Types.String,
      enum: ['pending', 'generating', 'completed', 'failed', 'skipped'],
      required: false,
    },
    usageLimits: {
      type: usageLimitsSchema,
      required: false,
    },
    copilotSettings: {
      type: new Schema(
        {
          dashboardEnabled: Schema.Types.Boolean,
          slackEnabled: Schema.Types.Boolean,
          editsEnabled: Schema.Types.Boolean,
          enabledBy: {
            type: new Schema({ _userId: Schema.Types.String, name: Schema.Types.String }, { _id: false }),
            required: false,
          },
          enabledAt: Schema.Types.Date,
        },
        { _id: false }
      ),
      required: false,
    },
    dataPrivacySettings: {
      type: new Schema(
        {
          hide: {
            type: new Schema(
              {
                enabled: Schema.Types.Boolean,
                payload: { type: Schema.Types.String, enum: [...DATA_PRIVACY_PAYLOAD_MODES] },
                messageContent: Schema.Types.Boolean,
                subscriber: Schema.Types.Boolean,
              },
              { _id: false }
            ),
            required: false,
          },
          filter: {
            type: new Schema({ enabled: Schema.Types.Boolean }, { _id: false }),
            required: false,
          },
          sensitiveFields: { type: [Schema.Types.String], default: undefined },
          updatedBy: {
            type: new Schema({ _userId: Schema.Types.String, name: Schema.Types.String }, { _id: false }),
            required: false,
          },
          updatedAt: Schema.Types.Date,
        },
        { _id: false }
      ),
      required: false,
    },
  },
  schemaOptions
);

if (process.env.NOVU_ENTERPRISE !== 'true') {
  organizationSchema.index(
    { name: 1 },
    {
      unique: true,
      partialFilterExpression: { name: 'Community Edition' },
    }
  );
}

/**
 * One Novu organization per sign-in organization: `externalId` is its id at the sign-in provider (Clerk on Cloud, Better
 * Auth on self-hosted). Its first requests make the Novu organization with an upsert on it, often several at once, and
 * only a unique index stops each of them from inserting its own copy, which then gets its own environments and API
 * keys. Community Edition organizations have none.
 *
 * Production doesn't build indexes from schemas (MONGO_AUTO_CREATE_INDEXES is off there): it is made there by hand,
 * once the `merge-duplicate-organizations` migration has retired the copies made before it.
 */
const ORGANIZATION_EXTERNAL_ID_INDEX = 'organization_external_id_unique';

const ORGANIZATION_EXTERNAL_ID_INDEX_KEYS = { externalId: 1 } as const;

/** Non-empty strings, as for users: MongoDB finds organizations by `externalId` with this index. */
export const ORGANIZATION_EXTERNAL_ID_PARTIAL_FILTER = { externalId: { $gt: '' } } as const;

organizationSchema.index(ORGANIZATION_EXTERNAL_ID_INDEX_KEYS, {
  unique: true,
  name: ORGANIZATION_EXTERNAL_ID_INDEX,
  partialFilterExpression: ORGANIZATION_EXTERNAL_ID_PARTIAL_FILTER,
});

export const Organization =
  (mongoose.models.Organization as mongoose.Model<OrganizationDBModel>) ||
  mongoose.model<OrganizationDBModel>('Organization', organizationSchema);
