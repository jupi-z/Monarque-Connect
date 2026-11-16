import type { ProductCode } from '../products/product-code.js';

export type AiDataClassification = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED';

export interface ModelGatewayRequest<TInput> {
  readonly contractVersion: 1;
  readonly requestId: string;
  readonly organizationId: string;
  readonly productCode: ProductCode;
  readonly purpose: string;
  readonly dataClassification: AiDataClassification;
  readonly inputDigest: string;
  readonly input: TInput;
  readonly createdAt: Date;
  readonly deadlineAt: Date;
}

export type ModelGatewayResult<TOutput> =
  | { readonly status: 'COMPLETED'; readonly output: TOutput; readonly modelRef: string; readonly policyVersion: string }
  | { readonly status: 'DISABLED' | 'UNAVAILABLE' | 'REJECTED'; readonly reasonCode: string };

/** Contract only: C6 defines no provider adapter or inference runtime. */
export interface ModelGatewayPort {
  generateStructured<TInput, TOutput>(request: ModelGatewayRequest<TInput>): Promise<ModelGatewayResult<TOutput>>;
}

export interface ToolDefinition {
  readonly toolId: string;
  readonly version: number;
  readonly actionClass: 'A0' | 'A1' | 'A2' | 'A3' | 'A4';
  readonly productCodes: readonly ProductCode[];
  readonly requiredPermission: string;
  readonly approvalRequired: boolean;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}
