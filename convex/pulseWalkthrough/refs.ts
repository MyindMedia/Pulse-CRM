import {makeFunctionReference} from 'convex/server';
// Explicit references permit offline type checking without remote code generation.
// The kind of each function is listed here so a misspelt or mis-kinded ref is a type error.
const kinds={
 'state:get':'query','state:byCall':'query','state:operation':'query',
 'state:budget':'mutation','state:accept':'mutation','state:reviewSuppression':'mutation','state:claim':'mutation','state:finish':'mutation',
 'actions:booking':'action','actions:dispatch':'action','actions:callback':'action','actions:sms':'action',
} as const;
export type PulseWalkthroughFunction=keyof typeof kinds;
export const ref=<N extends PulseWalkthroughFunction>(name:N)=>makeFunctionReference<(typeof kinds)[N]>(`pulseWalkthrough/${name}`);
