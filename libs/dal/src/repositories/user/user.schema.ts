import mongoose, { Schema } from 'mongoose';

import { schemaOptions } from '../schema-default.options';
import { UserDBModel } from './user.entity';

const userSchema = new Schema<UserDBModel>(
  {
    firstName: Schema.Types.String,
    lastName: Schema.Types.String,
    email: Schema.Types.String,
    profilePicture: Schema.Types.String,
    resetToken: Schema.Types.String,
    resetTokenDate: Schema.Types.Date,
    resetTokenCount: {
      reqInMinute: Schema.Types.Number,
      reqInDay: Schema.Types.Number,
    },
    showOnBoarding: Schema.Types.Boolean,
    showOnBoardingTour: Schema.Types.Number,
    tokens: [
      {
        providerId: Schema.Types.String,
        provider: Schema.Types.String,
        accessToken: Schema.Types.String,
        refreshToken: Schema.Types.String,
        valid: Schema.Types.Boolean,
        lastUsed: Schema.Types.Date,
        username: Schema.Types.String,
      },
    ],
    password: Schema.Types.String,
    failedLogin: {
      times: Schema.Types.Number,
      lastFailedAttempt: Schema.Types.Date,
    },
    servicesHashes: {
      plain: Schema.Types.String,
    },
    jobTitle: Schema.Types.String,
    externalId: Schema.Types.String,
  },
  schemaOptions
);

// Create a unique index for email field only when self-hosted
if (process.env.IS_SELF_HOSTED === 'true') {
  userSchema.index(
    { email: 1 },
    {
      unique: true,
    }
  );
}

/**
 * One Novu user per sign-in account: `externalId` is the account's id at the sign-in provider (Clerk on Cloud, Better
 * Auth on self-hosted). A person's first requests make their user with an upsert on it, often several at once, and only
 * a unique index stops each of them from inserting its own copy. Users from before the sign-in provider have none.
 *
 * Production doesn't build indexes from schemas (MONGO_AUTO_CREATE_INDEXES is off there): the `merge-duplicate-users`
 * migration merges the copies made before this index, then creates it.
 */
export const USER_EXTERNAL_ID_INDEX = 'user_external_id_unique';

export const USER_EXTERNAL_ID_INDEX_KEYS = { externalId: 1 } as const;

/**
 * Non-empty strings. MongoDB finds users by `externalId` with this index, which it doesn't with `$type: 'string'`, and
 * users with no `externalId`, or a null one, are left out.
 */
export const USER_EXTERNAL_ID_PARTIAL_FILTER = { externalId: { $gt: '' } } as const;

userSchema.index(USER_EXTERNAL_ID_INDEX_KEYS, {
  unique: true,
  name: USER_EXTERNAL_ID_INDEX,
  partialFilterExpression: USER_EXTERNAL_ID_PARTIAL_FILTER,
});

export const User =
  (mongoose.models.User as mongoose.Model<UserDBModel>) || mongoose.model<UserDBModel>('User', userSchema);
