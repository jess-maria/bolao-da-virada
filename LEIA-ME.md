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
- Jogos de 6 a 20 números, agrupados pelo bolão da lotérica de onde vieram (com o valor
  pago). Os 48 jogos dos 17 comprovantes de 29 e 30/12/2026 (11 bolões, R$ 2.959,50)
  foram gravados direto no banco.
- Cada pessoa vê um Pix copia e cola com o valor das suas cotas (aparece quando o valor
  da cota e a chave Pix estão preenchidos em "Organização do bolão"). A cobrança pelo
  WhatsApp também leva o código.
- O botão "Convidar pelo WhatsApp" (em Organização do bolão) monta a mensagem
  com o link que já traz o código do convite. Sem esse código ninguém de fora
  consegue se cadastrar.
- Telefones só aparecem para quem organiza. Senhas ficam guardadas embaralhadas
  (PBKDF2); 5 senhas erradas seguidas travam aquele telefone por 10 minutos.

Arquivos:
- `public/index.html`: a página.
- `src/index.js` e `src/api.js`: o servidor (Cloudflare Worker).
- Banco: Cloudflare D1 `bolao-familia` (tabelas criadas sozinhas no primeiro acesso).

## No ar

- **Endereço:** https://bolao-da-virada.k95y2n4956-a9f.workers.dev
- Cloudflare: conta **pessoal** da Jessica (a mesma do GitHub), Worker `bolao-da-virada`,
  ligado ao GitHub **jess-maria/bolao-da-virada** (privado). **Nunca** usar as contas da HFC.
- O código do convite é o segredo `CONVITE` do Worker. Quem organiza vê o código e o
  link prontos em "Organização do bolão". Para trocar: `npx wrangler secret put CONVITE`.

## Onde fica cada coisa

- **Fonte oficial:** Drive `Jessica\bolao-familia` (sem `.git`, sem `node_modules`).
- **Cópia para rodar e repositório git:** `C:\Users\User\Documents\claude\apps\bolao-familia`.
  O `.dev.vars` de lá é só de teste (`CONVITE=teste123`) e não vai para o GitHub.
- Teste no PC: `npm install` e `npm run dev` → http://localhost:5210
  (launch.json `bolao-familia`). Abrir `http://localhost:5210/?convite=teste123`.

## Publicar uma mudança

Mudar no Drive → robocopy para o PC → `git add -A`, `git commit`, `git push`.
O Cloudflare publica sozinho em menos de 1 minuto.

Num PC novo: `git clone https://jess-maria@github.com/jess-maria/bolao-da-virada.git`
(o `jess-maria@` faz o Windows pedir o login da conta pessoal, não o da HFC) e
`npx wrangler login` com a conta pessoal do Cloudflare.