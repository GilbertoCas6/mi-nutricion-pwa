# Lista de pruebas

- Verificar el repositorio público antes de hacer commit. Excluir datos personales, credenciales privadas, identificadores en texto claro e `index.base.html`.
- Confirmar el origen de JavaScript, modo Personal, selección del archivo y permiso por archivo `drive.file` en Google.
- Comparar totales, comidas, historial y peso contra la hoja y el dashboard vigentes. Revisar el promedio móvil por fecha.
- Usar respuestas simuladas para comprobar escrituras durante el desarrollo. Cualquier escritura de prueba sobre datos reales requiere autorización separada.
- Probar expiración, cierre de sesión, sincronización, caché estática, vista móvil, instalación y apertura desde el icono.
- La lectura previa al guardado detecta pesajes existentes. Web Locks coordina pestañas del mismo navegador cuando está disponible. Sheets API directa carece de una restricción única por fecha que coordine escrituras simultáneas de distintos dispositivos o del dashboard Apps Script.
- Verificar la ejecución de GitHub Actions y la URL de Pages antes de informar que se publicó.
