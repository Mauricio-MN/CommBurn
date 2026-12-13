# Guia de manutenção de código e documentação

Este guia define como investigar e implementar mudanças no CommBurn sem duplicar lógica, misturar responsabilidades ou contornar contratos de compatibilidade. Ele também organiza a revisão dos documentos existentes; não autoriza uma reescrita em massa nem substitui decisões explícitas do usuário.

## Ordem de autoridade

1. Instruções explícitas do usuário e TABUs de compatibilidade são obrigatórios.
2. Contratos normativos — especialmente [PROJECT_FORMAT.md](./PROJECT_FORMAT.md) e [PLUGIN_CLI_CONTRACT.md](./PLUGIN_CLI_CONTRACT.md) — definem o comportamento que deve ser preservado.
3. Código e testes mostram o comportamento atualmente implementado; não tornam correto um comportamento que viola um contrato.
4. Guias, README e planos explicam o estado do produto e devem ser reconciliados com as fontes acima.

Se código, teste e contrato divergirem, não altere o contrato para justificar o código nem mude comportamento significativo por suposição. Identifique a diferença, determine se é regressão ou mudança de produto e peça decisão quando a resolução afetar dados, compatibilidade ou UX de forma ambígua.

## Fluxo obrigatório antes de alterar código

1. **Preservar o estado existente:** confira branch, `git status` e diff. Não reverta, reformate nem incorpore mudanças alheias à tarefa.
2. **Ler o contexto certo:** leia os contratos e guias diretamente relacionados, o módulo que contém a responsabilidade e os testes que descrevem o comportamento atual.
3. **Procurar antes de criar:** pesquise símbolos, fluxos, módulos e testes existentes em todas as superfícies relevantes. Siga os chamadores até encontrar o ponto real de entrada e saída; não implemente uma segunda versão de algo já oferecido por helper ou módulo.
4. **Delimitar a mudança:** declare o comportamento que muda, os invariantes que precisam permanecer e os arquivos que realmente precisam ser tocados. Mudanças de UX com mais de uma interpretação razoável devem ser esclarecidas antes de escolher uma.
5. **Reproduzir e corrigir a causa:** crie ou ajuste um teste focal que falhe pelo problema observado; corrija a origem do problema, não apenas a aparência do sintoma.
6. **Validar o requisito exato:** execute os testes menores que cobrem a alteração e os testes de integração afetados. Revise o diff completo, `git diff --check`, imports, localizações e documentação relacionada.

## Modularidade e limites de responsabilidade

- `src/core/` contém modelo, validação, geometria e regras reutilizáveis sem DOM, navegador ou Electron. UI, CLI, ferramentas de IA, plugins e adaptadores chamam o núcleo; não recalculam unidades nem geometria em paralelo.
- `src/ui/` contém módulos focados em uma responsabilidade coesa e testável. O `src/app.js` compõe estado e eventos; evite ampliar seu monólito com novas regras ou controles quando houver uma fronteira de módulo apropriada.
- Modularidade não significa criar arquivos, classes ou abstrações para cada função. Antes de extrair código, identifique uma responsabilidade estável, seus consumidores e como a nova fronteira reduz acoplamento ou permite teste/reuso. Para lógica específica de um fluxo, prefira o módulo dono desse fluxo.
- Reutilize funções e mecanismos existentes. Se um helper não atende, amplie-o de modo compatível ou explique por que uma implementação separada é necessária; não copie e renomeie uma regra existente.
- Mantenha catálogo de ferramentas, slots de extensão, unidades, internacionalização, validação, histórico e fluxo de estado nas respectivas fontes existentes. Não crie estado ou catálogo paralelo.
- Mude apenas call sites dependentes da alteração. Evite refactors oportunistas, formatação em massa e limpeza sem relação direta com a tarefa.

## TypeScript gradual no núcleo

`src/core/` e `src/machine/` estão em TypeScript (18 de 18 arquivos convertidos no saneamento de 2026-12-13), sem mudar caminhos: a fonte `src/core/foo.ts` compila para `src/core/foo.js`, no mesmo diretório, e o `.js` gerado continua versionado. Importadores (UI, CLI, servidor, testes), `build:www`, Electron, Android/Capacitor e plugins seguem apontando para os mesmos `.js`; nenhuma plataforma passa a exigir runtime novo.

Fluxo ao tocar um arquivo já convertido:

1. Edite somente o `.ts` — ele é a fonte da verdade. Nunca edite à mão o `.js` gerado ao lado dele.
2. Rode `npm run build:core` (`tsc -p tsconfig.build.json`) para regenerar o `.js`.
3. Commite `.ts` e `.js` gerado juntos, no mesmo commit.

`npm run typecheck` cobre as fontes `.ts` de `src/core/` e `src/machine/`; os `.js` gerados ao lado delas não são editados à mão nem entram nos pacotes www/Android/desktop como fonte. O CI roda `build:core` e falha se o `.js` versionado divergir do que as fontes `.ts` geram, então esquecer o passo 2 ou editar o `.js` à mão quebra o CI, não a produção. Ao converter um arquivo novo: renomeie para `.ts`, remova o `// @ts-check`, transforme os `@typedef`/`@param`/`@returns` em tipos TypeScript, rode `build:core` e confira que o `.js` gerado só muda em formatação/comentários em relação ao anterior.

## TABUs de compatibilidade

- Nunca remova, renomeie, arredonde, rasterize, reinterprete ou descarte silenciosamente dados de projetos editáveis para tornar carga, conversão ou exportação mais fácil.
- Toda mudança de schema persistido incrementa a versão do formato, converte uma versão por vez e inclui fixtures de todas as versões suportadas. Teste igualdade do documento (`createDocument`) e da renderização (`renderSvg`) quando representável; recuse explicitamente o que não puder ser preservado.
- Nunca salve migrações sobre o arquivo original sem uma ação explícita do usuário.
- Preserve `svg-image` como referência visual; não o vetorize por rastreamento raster como substituto implícito da importação SVG nativa.
- Mantenha milímetros como unidade canônica e origem/sentido dos eixos sob controle explícito do usuário.
- Não anuncie suporte de exportador, máquina, CLI, plugin ou build sem testar esse caminho e preservar sua semântica.

## Atualização de documentação

Atualize o documento diretamente relacionado na mesma mudança de comportamento. Para uma revisão ampla, audite cada afirmação técnica contra código, testes, manifests e workflows; marque-a como **atual**, **desatualizada**, **planejada** ou **não verificável** antes de reescrever. Roadmap não é descrição de funcionalidade existente. Números de versão, nomes de arquivos, comandos e limites precisam apontar para uma fonte de verdade única.

### Ordem obrigatória para documentar um recurso novo ou alterado

1. **Mapear os documentos afetados na investigação:** associe a mudança ao contrato normativo ou à arquitetura que define esse comportamento. Não espere até o fim para descobrir onde a documentação pertence.
2. **Atualizar primeiro a fonte de contrato:** `PROJECT_FORMAT.md` para dados persistidos e migrações; `PLUGIN_CLI_CONTRACT.md` para API, plugins e formatos de integração; `UI_ARCHITECTURE.md` para módulos e interação da interface. Um recurso pode tocar mais de um contrato, mas não crie uma página nova quando um contrato existente é o lugar certo.
3. **Atualizar a arquitetura e o guia do produto:** registre responsabilidades dos módulos e fluxo real em `UI_ARCHITECTURE.md`; atualize `PROJECT_GUIDE.md` para refletir o que o produto já faz, suas limitações ou o roadmap. Separe claramente comportamento implementado de trabalho planejado.
4. **Atualizar a documentação de uso:** ajuste `README.md` quando a descoberta, instruções, suporte ou limitação visível ao usuário mudar. Não copie para ele o contrato técnico inteiro.
5. **Atualizar release/build quando aplicável:** `RELEASING.md`, changelog ou notas de versão só mudam quando a tarefa inclui uma release/build ou altera seu procedimento. Políticas não são alteradas sem autorização.
6. **Revisar as instruções de agentes por último:** ajuste `.github/skills/` e `.github/copilot-instructions.md` apenas se a mudança alterar o workflow obrigatório ou tornar uma orientação existente falsa; elas não substituem contratos do produto.
7. **Conferir tudo contra o resultado final:** links, nomes, exemplos, versões e limitações devem corresponder ao código e aos testes. Complete a documentação na mesma mudança de código; não deixe a atualização como tarefa futura.

Exemplo de roteamento: alterar a ordem de execução das camadas pede documentação de interação em `UI_ARCHITECTURE.md` e regra de produto em `PROJECT_GUIDE.md`; não exige mudança de `PROJECT_FORMAT.md` se a ordem já é representada pelo array `layers` e nenhum dado/schema mudou.

### Ordem proposta para reconciliar os Markdown existentes

1. **Regras que influenciam mudanças:** `.github/copilot-instructions.md` e os dois `.github/skills/*/SKILL.md`. Corrigir orientação que contradiz APIs ou regras implementadas e garantir que os skills apontem para contratos atuais.
2. **Contratos e arquitetura:** `docs/PROJECT_FORMAT.md`, `docs/PLUGIN_CLI_CONTRACT.md` e `docs/UI_ARCHITECTURE.md`. Conferir versões, APIs, suportes, fluxos, módulos e TABUs diretamente no código e nos testes.
3. **Estado e planos do produto:** `docs/PROJECT_GUIDE.md` e `docs/INTERNATIONALIZATION_PLAN.md`. Separar claramente o que existe, o que está incompleto e o que é apenas roadmap; remover inventários e etapas já superados.
4. **Orientação ao usuário e builds:** `README.md` e `docs/RELEASING.md`. Conferir comandos, experiência atual, limitações, versões, canais, workflows, nomes e retenção dos artefatos contra `package.json` e `.github/workflows/`.
5. **Políticas:** `PRIVACY.md` e `CODE_OF_CONDUCT.md`. Verificar fatos operacionais com o repositório, mas não inferir nem alterar compromissos legais, contatos ou regras comunitárias sem confirmação do responsável. Preservar atribuições de textos de terceiros.

### Sinais de divergência encontrados

- `docs/PLUGIN_CLI_CONTRACT.md` mostrava um envelope de projeto v2, embora o código já estivesse no v4; o contrato foi corrigido nesta revisão.
- `.github/skills/plugin-cli-contract/SKILL.md` dizia que `context.i18n` e catálogos de plugin ainda eram planejados. Essa orientação já foi corrigida; o contrato e o host descrevem essas APIs como implementadas.
- `docs/UI_ARCHITECTURE.md` afirma que a vetorização só aceita imagem sem transforms; o fluxo atual pede confirmação para redefinir rotação/distorção antes de substituir a imagem, preservando posição e dimensões métricas.

Esses exemplos orientam a auditoria; não justificam mudar dados, interfaces ou APIs só para fazer a implementação coincidir com um texto antigo.

## Sistema de plugins: estado e evolução proposta

### Estado verificado

- API v1 carrega módulos locais `plugin.mjs` do diretório de dados do usuário nas builds desktop. O manifesto aceita metadados e catálogos locais; o plugin exporta `activate(context)` e pode registrar elementos HTML em slots nomeados.
- `context.document.get()` devolve uma cópia do documento. `context.document.addElement()` valida a camada e chama `createDocument` antes de atualizar o modelo e o histórico. Portanto, o caminho documentado de adicionar um objeto não permite inserir silenciosamente geometria inválida.
- Não existe uma API para o plugin salvar dados próprios no projeto. `createDocument` devolve somente os campos conhecidos, e `serializeProject` serializa esse modelo normalizado. Acrescentar um campo arbitrário em um objeto/documento pode ser descartado durante a normalização, não é uma extensão persistente suportada.
- O host não apresenta catálogo comunitário, instalador, atualizador, permissões granulares ou isolamento: o código do plugin roda no renderer sem sandbox e com acesso amplo à aplicação. O facade `context` é uma convenção/API, não uma fronteira de segurança contra código malicioso.
- API v1 não registra controladores nem exportadores. A UI chama `planGrblJob`; o envio desktop chama `renderGrblJob` e o transporte serial se baseia em `GrblConnection`. O transporte USB serial do Android também continua executando o protocolo GRBL; não é uma API genérica de máquinas.
- Assim, plugins podem adicionar UI e objetos que o núcleo já valida; não podem hoje adicionar metadata persistente suportada nem integrar um novo tipo de máquina como extensão instalável. Isso exigiria alterar o produto, o core e o contrato, não apenas escrever um `plugin.mjs`.

### Addons JavaScript e preenchimentos

- O modelo de addon pretendido aqui é um módulo JavaScript carregado no runtime do editor, não código executável embutido no projeto salvo. A carga dinâmica local já existe no desktop; isso, sozinho, não permite ao addon substituir funções privadas do core.
- Um algoritmo novo pode ser adicionado como recurso nativo com mudança relativamente localizada. Como addon drop-in, porém, não funciona hoje: a allowlist em `src/core/layers.js`, as opções em `src/ui/layers-panel.js` e o despacho em `src/core/document.js`/`src/core/pattern-fill.js` são fixos, e valores desconhecidos são rejeitados na normalização.
- O ponto de extensão necessário pode ser específico: registro de estratégias de preenchimento que forneçam metadados e uma função determinística em mm, consumida pelo seletor, pelo planejamento/exportação e pela CLI. Isso não exige um SDK amplo para todo o editor, mas exige validação de trajetórias, limites de complexidade e um comportamento explícito quando o addon não estiver disponível.
- Se um identificador de preenchimento de addon for persistido, a regra TABU continua valendo: versionar o formato, migrar uma versão por vez e preservar o identificador quando o addon estiver ausente. O projeto salvo nunca deve carregar nem executar o código JavaScript do addon.

### Sequência recomendada antes de anunciar suporte comunitário

1. **Fechar o contrato atual:** publicar um plugin de exemplo que possa ser instalado e removido manualmente, com versão/API declaradas, testes automatizados, exemplos de falha e matriz do que funciona em desktop, web e Android. Distinguir API existente de capacidades não suportadas.
2. **Projetar dados de extensão sem corromper projetos:** decidir explicitamente onde vive o namespace de extensões no envelope do projeto. Recomendação para avaliação: um mapa separado e namespaced, por exemplo `extensions["publisher.plugin-id"] = { version, data }`, não campos arbitrários dentro de `document`, `layers` ou objetos. O core deve preservar valores desconhecidos ao abrir/salvar, limitar tamanho e JSON válido, e não interpretar dados de plugin. Plugins desativados/ausentes devem sobreviver a round-trip sem perda.
3. **Aplicar a regra de formato:** introduzir essa capacidade somente com incremento de schema, conversões v4→v5 explícitas, fixtures v1–v4 e testes de igualdade do modelo e `renderSvg`. Testar abrir, editar conteúdo normal, salvar sem o plugin, reabrir com o plugin e fazer round-trip novamente. Não deixar a implementação descartar dados antes do incremento.
4. **Definir confiança e permissões:** decidir se plugins comunitários continuam sendo apenas código local instalado e revisado pelo usuário ou se haverá distribuição/instalação gerenciada. Antes de qualquer catálogo comunitário, especificar origem, atualização, remoção, compatibilidade, permissões visíveis e tratamento de plugins quebrados. Enquanto não houver isolamento/capacidades, avisar claramente que plugin confiável pode acessar o renderer e ações da aplicação.
5. **Só então desenhar adapters de máquina:** primeiro separar um plano de trabalho canônico, independente do protocolo, do compilador/comunicação de cada máquina. Definir contrato para capacidades, validação de limites, geração de comandos, conexão/estado, pausa/parada e movimento manual, com ações de hardware sempre explícitas. Um adapter não pode reinterpretar geometria nem contornar `createDocument`.
6. **Validar cada adapter em ambiente isolado:** suportar um controlador simulado, fixtures de trajetórias/comandos, recusa de tipos não representáveis e testes de segurança de estado; comparar o plano/previsão com o que será enviado. Hardware real exige ensaio próprio antes de declarar compatibilidade.

O formato exato de `extensions` e a superfície do adapter de máquina são decisões de arquitetura/API pública. Não as implementar por adivinhação: preservar dados e a separação entre core, UI e protocolo precisa estar acordado e testado primeiro.

## Critérios para concluir a revisão documental

- Todos os Markdown listados no inventário foram revisados; cada afirmação técnica importante tem fonte de verificação.
- Contratos não contradizem entre si nem as regras TABU; divergências de comportamento foram resolvidas como correções de código ou decisões explícitas, não por edição cosmética.
- Recursos atuais, limitações e itens planejados estão identificados separadamente.
- Links relativos e caminhos de arquivos existem; comandos e nomes de workflows foram conferidos.
- Mudanças de produto atualizam README/guias pertinentes; mudanças de schema atualizam contrato e fixtures; mudanças de API atualizam contrato, exemplos e testes.
- A revisão não altera documentos de política sem aprovação nem mistura alterações de trabalho já existentes.

## Política de dependências

- `package-lock.json` é sempre versionado junto de qualquer mudança em `package.json`; instalação de referência é `npm ci`, nunca edição manual do lockfile.
- Atualizações patch/minor entram uma dependência (ou grupo coeso, como os pacotes Capacitor) por commit, com `npm test` verde e verificação da camada afetada (web, Android, empacotamento desktop, navegador) antes de fechar.
- Upgrade major com breaking change não é manutenção autônoma: vira proposta registrada com impacto, especialmente quando envolve Capacitor, Electron/electron-builder, `serialport`, plugins nativos ou o sistema de plugins.
- Plugins não são removidos nem enfraquecidos para resolver aviso de dependência. Isso inclui o host de plugins do desktop, plugins locais/confiáveis, o plugin proprietário de tema, os plugins Capacitor oficiais e o plugin local `file:plugins/capacitor-usb-serial`. Na dúvida entre atualizar e preservar plugin, preserva-se o plugin e registra-se a dívida.
- Avisos de depreciação de transitivos são rastreados até a dependência direta que os traz. Override de transitivo só com justificativa registrada e verificação de empacotamento; nunca `npm audit fix --force`.
- Auditoria de dependências (`npm audit`, `npm outdated`) é rodada a cada fase de manutenção e antes de release, com o resultado registrado, mesmo quando o registro não permite a consulta de auditoria no ambiente.


## Fechamento do saneamento de 2026-12-13 e rotina leve

Métricas contra a linha de base (commit `4377e3d`):

| Métrica | Antes | Depois |
|---|---:|---:|
| `src/app.js` | 4.220 linhas | 932 linhas (−78%), composição/estado apenas |
| Módulos em `src/ui/` | — | 46 arquivos, nenhum monolito novo |
| Testes (`npm test`) | 315 | 433, de comportamento (sem afirmar string de HTML/fonte) |
| Núcleo/máquina | JavaScript sem tipos | TypeScript 18/18, zero `any` explícito |
| Checks | nenhum | `lint` (0 erros), `format:check`, `typecheck`, trava CI contra `.js` gerado divergente; CI em Node 24 |
| Imagens do repo | `commburn.png` 2,0 MB + `commburn-icon.png` 1,1 MB | 795 KB; ícone órfão desversionado |
| Dependências | Capacitor 8.6, clipper2-ts 2, Electron 45.2 | Capacitor 9.2, clipper2-ts 3.0.0, svg-pathdata 9.0.0, Electron 45.7, Playwright 1.66, opentype.js 2.0.2 |
| Arquivos versionados | 172 | 239 (módulos, fontes `.ts` e testes novos) |

Correção anunciada (2026-12-13, aprovada pelo Maurício): `svg-pathdata` atualizado de 6.0.3 para 9.0.0. A 9.x corrige a conversão de arcos rotacionados — a 6.x gerava cúbicas que nem terminavam no ponto final do arco —, ou seja, SVGs importados com arco rotacionado passam a ter a geometria correta; os demais casos foram caracterizados antes/depois e não mudaram. Há teste de regressão em `tests/svg-import.test.js`. A 9.x exige Node ≥ 24.14 no ambiente de desenvolvimento (`engines` atualizado) e o pacote passou de `lib/` para `dist/` (imports, `build-www` e a lista de arquivos do servidor local ajustados).

Rotina leve, a cada release:

1. `npm ci`, `npm test`, `npm run lint`, `npm run format:check`, `npm run typecheck` e `npm run build:www` verdes.
2. `npm outdated` e `npm audit` registrados; patch/minor um por commit, major como proposta com caracterização antes/depois.
3. Verificação manual do que o CI não cobre: `test:browser`, APK Android com os 3 plugins (filesystem, share, usb-serial) em aparelho, instalador Windows e MSIX.
4. Nenhuma plataforma ou plugin é removido para fazer a rotina caber; o que não der para verificar vira registro, não silêncio.
