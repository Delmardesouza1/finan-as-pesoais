# Economiza — Controle de Gastos

App mobile de finanças pessoais feito com Expo/React Native. Registro de despesas/receitas, categorias, dashboard mensal e escaneamento de notas fiscais via OCR.

## Funcionalidades

- Autenticação: e-mail/senha + Google OAuth
- Dashboard: gasto do mês, por categoria, lançamentos recentes
- CRUD de transações (despesa/receita) com categorias personalizadas
- Escaneamento de recibos com OCR (ML Kit)
- Dados salvos localmente (SQLite via `expo-sqlite`)
- Sessão persistente via `expo-secure-store`

## Stack

- Expo SDK 58 (React Native 0.88, React 19)
- expo-sqlite, expo-secure-store, expo-auth-session (Google), expo-image-picker, expo-web-browser, expo-crypto
- react-native-mlkit-ocr (plugin nativo via config plugin)

## Instalação

```bash
# 1) Clone o repositório
git clone <seu-repo-url>
cd controle-gastos

# 2) Instale dependências
npx expo install

# 3) Configure variáveis de ambiente (opcional)
cp .env.example .env
# Edite .env com seu GOOGLE_CLIENT_ID se quiser login Google

# 4) Inicie o servidor de desenvolvimento
npx expo start
```

## Google OAuth (opcional)

1. Crie um projeto no [Google Cloud Console](https://console.cloud.google.com)
2. Configure **OAuth 2.0 Client IDs** para Android e iOS (ou Web para testes)
3. Adicione `GOOGLE_CLIENT_ID` ao `.env`:
   ```
   GOOGLE_CLIENT_ID=seu-client-id.apps.googleusercontent.com
   ```
4. Em `App.js`, o `Google.useAuthRequest` já lê de `Constants.expoConfig?.extra?.googleClientId` (Expo Config Plugin) ou da variável de ambiente.

## Build (EAS)

```bash
# Desenvolvimento (para testar OCR nativo)
npx eas-cli@latest build --profile development --platform android

# Preview / Produção
npx eas-cli@latest build --profile preview --platform android
npx eas-cli@latest build --profile production --platform android
```

## Scripts úteis

| Comando | Descrição |
|---------|-----------|
| `npx expo start` | Inicia Metro |
| `npx expo lint` | ESLint |
| `npx tsc --noEmit` | TypeCheck (se usar TS) |
| `npx expo-doctor` | Diagnóstico de dependências |

## Estrutura

```
├── App.js              # App completo (single-file por simplicidade)
├── app.json            # Config Expo + plugins
├── eas.json            # Perfis de build EAS
├── plugins/
│   └── with-mlkit-ocr-gradle-fix.js  # Config plugin nativo para OCR
├── assets/             # Ícones, splash, favicon
└── .gitignore          # Ignora .env, eas.json, logs, builds, plugins locais
```

## Segurança

- **Nunca** commite `.env`, `eas.json` (contém projectId/owner), credenciais ou chaves
- Senhas armazenadas como hash SHA-256 + salt (`economiza_salt_v2`)
- Dados ficam no dispositivo do usuário (SQLite local)

## Licença

MIT