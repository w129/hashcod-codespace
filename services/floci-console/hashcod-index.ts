import { createApiApp, createBunFetch, type RequestTimeoutServer } from './app';
import { loadEmulatorManifest } from './service/emulatorManifest';
import { acceptsGateway, requiredGatewayToken } from './hashcod-gateway-auth';

const token = requiredGatewayToken(process.env.HASHCOD_FLOCI_GATEWAY_TOKEN);
await loadEmulatorManifest();
const proxy = createBunFetch(createApiApp());

export default {
  port: Number(process.env.PORT ?? 4500),
  fetch(request: Request, server?: RequestTimeoutServer) {
    if (!acceptsGateway(request, token)) {
      return new Response('Forbidden', { status: 403, headers: {'Cache-Control': 'no-store'} });
    }
    return proxy(request, server);
  },
};
