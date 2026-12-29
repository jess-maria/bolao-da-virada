# Bolão da Família (Mega da Virada)

Site do bolão da família. Cada pessoa faz o próprio cadastro (nome completo,
telefone e uma senha) pelo link do convite e depois entra com telefone e senha.
Ninguém precisa criar conta para ninguém.

- **A primeira pessoa que se cadastrar vira quem organiza.** Cadastre-se você
  logo depois de publicar, antes de mandar o link para a família.
- Quem organiza pode: marcar pagamentos, cobrar pelo WhatsApp, criar senha nova
  para quem esqueceu, passar a organização para outra pessoa, colocar quem não
  usa celular (só o nome), registrar jogos, enviar a foto do comprovante e
  lançar o resultado e o prêmio.
- O botão "Convidar pelo WhatsApp" (em Organização do bolão) monta a mensagem
  com o link que já traz o código do convite. Sem esse código ninguém de fora
  consegue se cadastrar.
- Telefones só aparecem para quem organiza. Senhas ficam guardadas embaralhadas
  (PBKDF2); 5 senhas erradas seguidas travam aquele telefone por 10 minutos.

Arquivos:
- `public/index.html`: a página.
- `functions/api/[[rota]].js`: o servidor (Cloudflare Pages Functions).
- Banco: Cloudflare D1 `bolao-familia` (tabelas criadas sozinhas no primeiro acesso).

## Onde fica cada coisa

- **Fonte oficial:** Drive `Jessica\bolao-familia` (sem `.git`, sem `node_modules`).
- **Cópia para rodar e repositório git:** `C:\Users\User\Documents\claude\apps\bolao-familia`.
  O `.dev.vars` de lá é só de teste (`CONVITE=teste123`) e não vai para o GitHub.
- Teste no PC: `npm install` e `npm run dev` → http://localhost:5210
  (launch.json `bolao-familia`). Abrir `http://localhost:5210/?convite=teste123`.

## Publicar pelo GitHub (primeira vez)

1. Repositório: **github.com/jess-maria/bolao-da-virada** (privado, na conta
   pessoal da Jessica; **não** usar a conta da HFC).
2. Na pasta do PC (já feito neste PC):
   `git remote add origin https://jess-maria@github.com/jess-maria/bolao-da-virada.git`
   e `git push -u origin main`. O `jess-maria@` no endereço faz o Windows
   pedir/usar o login da conta pessoal, e não o da HFC.
3. Criar o banco: `npx wrangler d1 create bolao-familia` → copiar o
   `database_id` para o `wrangler.jsonc` (no Drive e no PC), commit e push.
4. No painel do Cloudflare: **Workers & Pages → Create → Pages → Connect to Git**
   → entrar com o GitHub **jess-maria** → escolher `bolao-da-virada`.
   Nome do projeto: `bolao-da-virada` (vira o endereço do site).
   - Build command: deixar vazio. Build output directory: `public`.
5. Em **Settings → Variables and Secrets** do projeto: criar o segredo
   `CONVITE` com um código difícil de adivinhar (ex.: `natal-chemin-7342`).
   Depois **Deployments → Retry deployment** para valer.
6. Abrir `https://bolao-da-virada.pages.dev/?convite=<o código>` e fazer **o seu**
   cadastro primeiro (vira quem organiza). Depois usar "Convidar pelo WhatsApp".

## Publicar uma mudança

Mudar no Drive → robocopy para o PC → `git add -A`, `git commit`, `git push`.
O Cloudflare publica sozinho em 1 ou 2 minutos.
