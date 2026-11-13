"""Container Network Studio — Jupyter Server extension (optional RUNTIME mode).

Design, validation, simulation and export live in the browser and never need this package. This extension only adds what a
browser cannot do: ask a container runtime installed on the same machine what networks it has, through read-only adapters.
Real network operations are DISABLED by default (``ContainerNetworkStudio.real_operations = False``).
"""
from .extension import _jupyter_server_extension_points, _load_jupyter_server_extension  # noqa: F401

__version__ = "1.0.0"
