export const name: string;
export const inject: string[];
export function allowsStudioCommand(action: string): boolean;
export function buildStudioTools(): unknown[];
export function apply(ctx: unknown): void;
