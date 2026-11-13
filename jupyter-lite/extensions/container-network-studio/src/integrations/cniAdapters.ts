// The runtime adapters the server extension can offer (server/container_network_studio/adapters). The frontend never talks to a
// runtime directly: it reads what each adapter reported (availability, OS, version, capabilities, permissions, networks,
// supported operations, errors) from /cns/api/runtime. This table documents what each adapter is meant to do.
export const ADAPTERS: Record<string, { label: string; needs: string; reads: string[]; writes: string }> = {
  cni: { label: 'Entorno CNI', needs: 'Linux con CNI_PATH y /etc/cni/net.d legibles', reads: ['configuraciones de /etc/cni/net.d', 'binarios de plugins presentes en CNI_PATH'], writes: 'nunca' },
  podman: { label: 'Podman', needs: 'podman en el PATH (Linux, o Podman machine en Windows/macOS)', reads: ['podman network ls / inspect', 'podman ps (contenedores en ejecución)'], writes: 'desactivado por defecto; requiere habilitar operaciones reales y confirmación' },
  containerd: { label: 'containerd (nerdctl)', needs: 'nerdctl en el PATH con acceso a containerd', reads: ['nerdctl network ls / inspect'], writes: 'desactivado por defecto' },
  dokploy: { label: 'Dokploy', needs: 'URL y token de API de Dokploy configurados en el servidor (nunca en el navegador)', reads: ['proyectos y aplicaciones visibles para el token'], writes: 'nunca' },
};
