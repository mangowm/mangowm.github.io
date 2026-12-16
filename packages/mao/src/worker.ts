import { handle } from "./app.ts";

export { FluxerGateway } from "./fluxer-gateway.ts";
export { Gateway } from "./gateway.ts";

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
    handle(request, env, {
      ctx,
      getGateway: () => env.GATEWAY.getByName("mao"),
      getFluxerGateway: () =>
        env.FLUXER_BOT_TOKEN ? env.FLUXER_GATEWAY.getByName("mao") : undefined,
    }),
} satisfies ExportedHandler<Env>;
