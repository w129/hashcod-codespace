# Aprendizaje de Metis en Jupyter MFA

El panel **Aprendizaje del notebook** usa la Fábrica de minirredes existente (MRN A-01). Entrena desde la Fábrica con el objeto roles_skills de config/roles-skills.json y publica juntos el ONNX y sus metadatos bajo la cuenta que usará Metis. La Fábrica mantiene un modelo activo por cuenta. Si ya usas una minired para otro flujo, integra los roles y vocabulario antes de sustituirla.

Abre un notebook, selecciona una celda y pulsa **Sugerir modo con minired**. Metis envía solo etiquetas fijas derivadas del tipo de celda, su contador de ejecución y la presencia de un error. Puedes usar el modo sugerido o elegir el correcto y pulsar **Guardar ejemplo**. La Fábrica registra esa corrección por cuenta. Exporta las observaciones desde la Fábrica para incorporarlas al siguiente entrenamiento. Guardar un ejemplo no cambia los pesos del modelo publicado.

El panel requiere una minired publicada para recomendar modos. La selección manual y las solicitudes a los proveedores de IA siguen disponibles por sus propias vías. El código de una celda solo se envía al proveedor de IA mediante la opción existente de compartirla.
