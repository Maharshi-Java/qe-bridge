export type * from './model.js';
export { parseKarate } from './parser.js';
export { convertFeature, convertKarate } from './converter.js';
export type { Conversion, ConversionWarning } from './converter.js';
export type * from './tracking.js';
export { validateConversion, type ConversionReport, type ValidationOptions, type UnresolvedItem } from './validate.js';
export { scanSecrets, type SecurityFinding } from './security.js';
export type { ValidationDiagnostic, GeneratedLocation } from './compiler.js';
export type { AssertionReview, DuplicateFinding } from './validation-ast.js';
export { migrateKarate, type MigrationOptions, type Decision, type AIWarning, type ConversionOrigin } from './assist.js';
export * from './provider.js';
export { identifyFeature } from './tracking.js';
export { allowedValidationImports } from './compiler.js';

export { renderFeature, renderProjectFeature, type ProjectPlan, type ProjectBinding } from './converter.js';
export { literal as projectLiteral } from './expressions.js';
export { analyzeTypeScript } from './compiler.js';

export { compilerOptions, location } from './compiler.js';
export { reviewAssertions, shape } from './validation-ast.js';
export { assertionMappings, execution } from './tracking.js';
