# Publicación

1. Con la cuenta propietaria, usa [Google Auth Platform en modo Personal](https://console.cloud.google.com/auth/overview/personal). Habilita Google Sheets API y Google Picker API en el mismo proyecto. Autoriza solo el origen `https://gilbertocas6.github.io` en el cliente OAuth de tipo Web.
2. Crea una clave de navegador para Picker con restricción de sitio `https://gilbertocas6.github.io/*` y restricción de API únicamente a Google Picker. Completa `config.js` con el Client ID público, la clave de navegador restringida y el número del proyecto. Conserva otros secretos en Google.
3. En el repositorio existente, configura Settings → Pages → GitHub Actions. Sube los archivos a su raíz. El workflow valida la configuración y publica únicamente los archivos estáticos.
4. En `https://gilbertocas6.github.io/mi-nutricion-pwa/`, conecta la cuenta propietaria y selecciona la hoja en Picker. Comprueba que Google rechace otras cuentas y que la PWA rechace una hoja distinta.
5. En Chrome Android o escritorio, instala desde el menú del navegador o desde el botón de instalación cuando Chrome lo ofrezca. Abre la app desde el icono y confirma que carga en una ventana independiente.

Referencias: [audiencia OAuth](https://support.google.com/cloud/answer/15549945), [modelo de tokens](https://developers.google.com/identity/oauth2/web/guides/use-token-model), [permisos de Sheets](https://developers.google.com/workspace/sheets/api/scopes), [Google Picker](https://developers.google.com/workspace/drive/picker/guides/web-picker-sample).
