import { createApiApp, createBunFetch, type RequestTimeoutServer } from './app';
import { loadEmulatorManifest } from './service/emulatorManifest';
import { acceptsGateway, requiredGatewayToken } from './hashcod-gateway-auth';
import { createKorniaPreview } from './hashcod-kornia-preview';

const token = requiredGatewayToken(process.env.HASHCOD_FLOCI_GATEWAY_TOKEN);
await loadEmulatorManifest();
const proxy = createBunFetch(createApiApp());
const preview = createKorniaPreview(request => proxy(request));

export default {
  port: Number(process.env.PORT ?? 4500),
  async fetch(request: Request, server?: RequestTimeoutServer) {
    if (!acceptsGateway(request, token)) {
      return new Response('Forbidden', { status: 403, headers: {'Cache-Control': 'no-store'} });
    }
    return (await preview(request)) ?? proxy(request, server);
  },
};

