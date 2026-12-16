import { handle, type FluxerGatewayLike } from "./app.ts";

export { Gateway } from "./gateway.ts";

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
    handle(request, env, {
      ctx,
      getGateway: () => env.GATEWAY.getByName("mao"),
      getFluxerGateway: (): FluxerGatewayLike | undefined => {
        if (!env.FLUXER_BOT_TOKEN) return undefined;
        const gateway = env.GATEWAY.getByName("mao");
        return {
          start: () => gateway.startFluxer(),
          state: () => gateway.stateFluxer(),
        };
      },
    }),
} satisfies ExportedHandler<Env>;
