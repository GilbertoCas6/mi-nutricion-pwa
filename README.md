# Mi Nutrición PWA

Interfaz personal para consultar alimentación y registrar pesajes y posiciones de seguros. La hoja privada es la fuente de datos. ChatGPT y MCP siguen gestionando las comidas.

## Acceso

Google Identity Services solicita `drive.file`. Google Picker concede acceso al archivo elegido. La PWA comprueba la huella SHA-256 del identificador antes de consultar Sheets API. Google Auth Platform debe estar en modo Personal para que Google autorice únicamente a la cuenta creadora. La huella solo ayuda a comprobar la selección del archivo. Los permisos de Google controlan el acceso real.

El repositorio y GitHub Pages distribuyen archivos estáticos. Los datos, el token OAuth y el archivo elegido permanecen en memoria del navegador. El service worker guarda únicamente el shell estático; iniciar sesión y leer datos requiere conexión.

[Guía de publicación](DEPLOYMENT-GUIDE.md) · [Lista de pruebas](WORK-CHECKLIST.md)
