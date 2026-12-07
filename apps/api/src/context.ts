import type { BlobStore } from "@theseus/discovery";
import type { ModelGateway } from "@theseus/model-providers";
import type { Runner } from "@theseus/verification";
import type { Db } from "./db";
import type { DevIdentityProvider, IdentityProvider } from "./auth";

export interface Ctx {
  db: Db;
  store: BlobStore;
  gateway: ModelGateway;
  runner: Runner;
  idp: IdentityProvider & Partial<Pick<DevIdentityProvider, "issue">>;
  allowUnisolated: boolean;
  /** Human sign-off on plans and changes. When false, verification gates alone decide. */
  requireApprovals: boolean;
  devAuth: boolean;
}
