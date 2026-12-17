# Arquitetura da interface CommBurn

Este guia descreve os limites atuais da interface e como acrescentar ferramentas sem duplicar geometria, unidades ou comportamento.

## TABUS de compatibilidade

**TABU:** nunca remova, rasterize ou reinterprete dados de um projeto editável para fazer uma atualização funcionar. Mudanças no schema exigem nova versão, conversões explícitas por versão e testes com fixtures que comparem modelo e SVG renderizado. Preserve o original; consulte o [contrato do formato](./PROJECT_FORMAT.md).

## Módulos do navegador

- `src/app.js`: composição dos módulos e dono do estado compartilhado (documento, seleção, máquina). Os módulos extraídos recebem esse estado por um objeto `ctx` com getters/setters explícitos; nenhum módulo cria globais novos. Restam no `app.js` só a composição, o estado, a inicialização e o carregamento de plugins desktop.
- `src/ui/app-shell.js`: locale da interface, leitura do documento a partir dos campos, commits de histórico e selo de salvamento.
- `src/ui/action-wiring.js`: idioma, ações de arquivo e botões da apresentação.
- `src/ui/editor-utils.js`: formatação, validação numérica, réguas, nomes de arquivo e download.
- `src/ui/document-controls.js`: controles de documento, origem/âncora, fundo do palco e fontes.
- `src/ui/stage.js`: tamanho da prancheta, réguas, grade, ímã (snap) e alças de seleção.
- `src/ui/selection-inspector.js`: transições de seleção, sincronização do inspetor e lista de camadas.
- `src/ui/inspector-fields.js`: campos do inspetor, propriedades rápidas e novo documento.
- `src/ui/selection-ops.js`: menu de contexto e operações de seleção/camada (mover, remover, copiar/colar, duplicar).
- `src/ui/layers-controller.js`: criação de camadas e ligação do painel de camadas; diálogo de atalhos.
- `src/ui/document-tabs.js`: abas de documento com histórico, seleção e placement por aba.
- `src/ui/document-io.js`: criação de texto/formas e importação/exportação SVG e de projeto.
- `src/ui/preview.js`: avisos (notice), status de seleção/ferramenta e renderização SVG principal.
- `src/ui/editor-wiring.js`: toolbar, controlador do canvas, atalhos de teclado e zoom da vista.
- `src/ui/image-editor.js`: importação/edição de imagem raster (editor local Jodit).
- `src/ui/image-vectorizer.js`: diálogo de vetorização raster→vetor com prévia em worker.
- `src/ui/presentation-controller.js`: modo de apresentação guiada sobre os controles reais.
- `src/ui/job-markers.js`: marcadores do trabalho (limites, origem/eixos, início/fim); só apresentação da referência calculada em worker.
- `src/ui/machine-simulation-view.js`: prévia e simulação da máquina (desenho, canvas de reprodução, progresso e timeline); só apresenta o plano recebido, sem semântica de movimento/origem.
- `src/ui/machine-controls.js`: direção/rótulos do jog, linha de estado da máquina, guardas de habilitação dos controles e settings do controlador ($30/$32, limites de movimento, eixos de jog).
- `src/ui/machine-session.js`: transporte (API do servidor ou plugin USB serial nativo), restauração da conexão, descoberta de portas, polling de trabalho/conexão e controle do trabalho (pausar/retomar/parar).
- `src/ui/machine-planning.js`: resolução do S máximo, decodificação de rasters das camadas de imagem, placement (modo/âncora de início, sistema de coordenadas), criação do plano e exportação de G-code.
- `src/ui/machine-wiring.js`: handlers dos botões da máquina (portas, conectar/simular/desconectar, settings/área, jog, placement, posição, zero, home e envio do trabalho), com a mesma ordem de guardas e os mesmos endpoints/payloads de antes.
- `src/ui/plugins.js`: carregador desktop local API v1 para os slots de extensão documentados.
- `src/ui/toolbar.js`: catálogo de ferramentas, atalhos visuais e estado ativo.
- `src/ui/canvas-controller.js`: seleção, conversão de coordenadas SVG/mm e interações de ponteiro.
- `src/ui/size-handles.js`: caixa de seleção com alças da ferramenta Tamanho (cálculo do redimensionamento e desenho das alças).
- `src/ui/raster-preview.js`: cache limitado de imagens temporárias para brilho de camada, brilho de seleção e prévia de arrasto.
- `src/ui/selection.js`: operações puras para substituir, alternar e combinar conjuntos selecionados.
- `src/ui/layers-panel.js`: interface delegada de camadas e configurações de operação.
- `src/ui/history.js`: snapshots imutáveis para desfazer/refazer.
- `src/ui/shortcuts.js`: mapeamento global de atalhos; preserva a digitação em controles editáveis.
- `src/ui/tooltips.js`: descrições nativas (`title`) e acessíveis (`aria-description`).
- `src/ui/presentation.js`: documento de demonstração temporário e filtragem das formas aceitas na simulação.
- `src/core/document.js`: normalização, validação, transformações e exportação compartilhadas.
- `src/core/svg-import.js`: conversão controlada de SVG em elementos métricos do núcleo. Caminhos com preenchimento e traço de cores diferentes viram dois objetos (preenchimento e traço) também na camada atual; com "dividir formas", cada subcaminho vira objetos próprios. A operação da camada altera só a aparência e a usinagem, nunca o objeto: `fill` preenche, gravação/corte mostram o contorno com a espessura real do traço; objetos continuam clicáveis por dentro. Importações maiores que a mesa são reduzidas proporcionalmente.

O núcleo não depende de DOM. A interface encaminha as operações ao modelo comum; não converta pixels em medidas por uma implementação paralela.

## Internacionalização

`src/core/i18n.js` resolve os locales suportados (`en`, `pt-BR`), faz fallback e formata mensagens sem depender do DOM. A interface persiste a escolha em `commburn.locale`; o locale não faz parte do documento. `translateDom` traduz elementos marcados e a toolbar, painel de camadas e atalhos recebem o tradutor para conteúdo dinâmico. A cobertura de diálogos, inspetor, máquina e notificações ainda está incompleta. Consulte o [plano e estado da internacionalização](./INTERNATIONALIZATION_PLAN.md).

## Prancheta e régua

A barra de cabeçalho da tela de desenho é seguida por uma área de trabalho alinhada ao topo; não há centralização vertical que deixe a prancheta distante do cabeçalho. A régua X ocupa a mesma coluna CSS que o SVG; a régua Y ocupa a mesma linha. O desenho usa `viewBox` em mm e preserva sua proporção de aspecto. Os rótulos das réguas são gerados da dimensão real atual, e o tamanho da prancheta é recalculado quando a janela, área de visualização ou dimensões mudam. Assim, a régua não usa posições relativas estimadas a partir da tela inteira.

O zoom da tela de desenho é apenas de visualização: não altera coordenadas, medidas, nem é salvo no projeto. Os botões `−`, `100%` e `+` ficam na barra da prancheta; o nível varia de 10% a 1600%, e o botão de percentual volta a 100%. Ctrl+roda do mouse (ou Cmd em macOS) amplia ou reduz mantendo o ponto sob o ponteiro. Não há atalhos de teclado nem gesto de pinça em toque. O cálculo fica em `src/ui/zoom.js`, sem DOM, e é coberto por `tests/zoom.test.js`. Em 100%, o tamanho da prancheta é idêntico ao padrão anterior.

## Objetos e ações

Tipos do modelo atual: `text`, `rect`, `ellipse`, `line`, `path`, `image` e `svg-image`. Caminhos mantêm dados SVG editáveis e são editados em subeditor visual separado, com âncoras e alças cúbicas; arcos e curvas suaves são normalizados para segmentos cúbicos. Paths podem carregar cor individual e modos de preenchimento/borda validados. Na vetorização de imagem, a prévia mantém as cores da imagem; paths aplicados usam sempre a cor dinâmica da camada. A borda é opcional, usa a cor da camada e tem espessura métrica. A edição de imagem usa `@jodit/image-editor` local (MIT); seu CSS injetado é a razão para permitir estilos inline no CSP, enquanto scripts seguem restritos à origem local e os pacotes têm rotas allowlisted. ImageTracerJS roda em Web Worker e converte cada região da imagem em um path fechado, sem gerar camadas. A paleta permite incluir/excluir cores antes de aplicar; o preview limita a entrada a 2 milhões de amostras e a saída a 15.000 paths, substituindo a imagem fonte (Desfazer restaura). A conversão usa a camada atual e exige imagem sem transforms. SVG estático incorporado continua sendo objeto visual, sem vetorizar. Dimensões e coordenadas são milímetros; rotação e distorção são graus. `rotationDeg` gira em torno do centro geométrico (texto: ponto de ancoragem); `skewXDeg` e `skewYDeg` aplicam cisalhamento afim, limitados a menos de 80 graus. “Distorcer/Warp” neste estágio significa cisalhamento, não malha livre ou deformação por nós.

## Importação SVG

Depois que um arquivo é selecionado, o diálogo oferece dois modos de importação vetorial: **uma camada por cor do SVG** ou **somente a camada atual**. O primeiro mantém cada cor em sua camada correspondente; o segundo atribui toda a geometria à camada selecionada e usa sempre a cor dela. `stroke-width` é aceito como propriedade visual, mas não expande o path nem altera a trajetória. O diálogo não oferece importação como referência visual. O parser `svgson` e `svg-pathdata` são locais e MIT; nenhum código é obtido da rede. As dimensões físicas aceitam `mm`, `cm`, `in`, `px`, `pt` ou `pc`; a viewport original é convertida para mm.

Importação vetorial recusa scripts, atributos de evento, referências externas, CSS `@import`, URLs CSS externas e elementos fora da allowlist. Um `DOCTYPE svg` é removido sem buscar DTDs externos. Entidades textuais internas simples são expandidas com limites de tamanho e recursão; entidades externas/de parâmetro e defaults `ATTLIST` não são suportados. Referências XML predefinidas e numéricas são decodificadas. Referências visuais já existentes em projetos continuam preservadas pelo núcleo, mas a interface não oferece modo de importação visual nem cria um objeto de referência para contornar geometrias incompatíveis. A importação ignora `metadata`, `title` e `desc` (conteúdo não gráfico), aplica e compõe transforms `matrix`, `translate`, `scale`, `rotate`, `skewX` e `skewY` em grupos, formas, paths, texto e imagens compatíveis, e converte grupos, `rect`, `circle`, `ellipse`, `line`, `path`, `polygon`, `polyline`, texto plano e imagens raster incorporadas. Formas giradas/distorcidas viram paths editáveis; transforms de texto devem preservar escala uniforme; imagens aceitam transforms com eixos ortogonais e sem reflexão. Recursos que não podem ser representados pelo modelo são recusados em vez de importados parcialmente. A importação vetorial pela API pode restaurar metadados de camadas quando `forceLayerId` não é informado. O limite de arquivo na interface é 10 MB para SVG e projetos; imagens raster aceitam até 25 MB e 20 milhões de pixels, passam pelo editor local e são incorporadas como PNG, dimensionadas inicialmente a 96 dpi e ajustadas em mm. Objetos de imagem não são aceitos diretamente pelo adaptador GRBL.

Na ferramenta Selecionar (`V`), Shift+clique alterna objetos na seleção e arrastar no espaço vazio cria uma caixa de seleção. O conjunto selecionado pode ser movido, redimensionado, duplicado, removido e copiado/colado; `Ctrl+C` copia sem modificar o original e `Ctrl+V` cola com deslocamento de 5 mm na camada ativa, mesmo se os objetos copiados vierem de outra camada. Na ferramenta Tamanho (`S`), a seleção ganha uma caixa com oito alças (quatro cantos e quatro meios de borda, de tamanho fixo na tela) e bordas arrastáveis: a borda estica um eixo, o canto estica os dois mantendo a proporção (Shift libera) e o lado oposto fica fixo; o tamanho mínimo é 0,1 mm. Arrastar o próprio objeto continua escalando proporcionalmente pelo centro. Texto só muda de tamanho de fonte. Imagens raster são esticadas à nova caixa (`preserveAspectRatio="none"`), tanto pelas alças quanto pelos campos de largura e altura do inspetor. Campos de texto mantêm os atalhos nativos do navegador. Uma operação em objetos de camadas bloqueadas é recusada; colar exige uma camada ativa desbloqueada. Rotação e distorção continuam disponíveis para um objeto por vez. Cada cartão de camada tem ações para movê-la para cima/baixo na ordem da lista, duplicar sua configuração e todos os seus objetos na mesma posição, e removê-la; a cópia começa desbloqueada. A ordem da lista é persistida e também define a ordem de grupos SVG e a execução sequencial das camadas no plano GRBL; não confundir com `objectOrder`, que ordena objetos dentro de uma camada.

O brilho de camada usa um raster temporário em cache; seleções com 20 ou mais objetos usam um brilho raster único e rasters temporários no arrasto quando possível. Trechos intercalados mantêm a ordem de desenho; seleções muito intercaladas, fontes web da página indisponíveis no SVG isolado ou falhas de rasterização usam a prévia vetorial. O cache é limitado, varia com a aparência e a escala e não integra o documento nem as exportações. Os vetores permanecem editáveis, o modelo é atualizado somente ao soltar, e cancelar restaura a prévia.

`npm run test:browser` automatiza essas interações no Chromium: uma árvore SVG recursiva de cinco níveis contém 1.024 quadrados e verifica raster, preservação do projeto, movimento, desfazer e cancelamento. Um segundo cenário verifica seleção intercalada e ordem visual. As esperas têm limites explícitos e a verificação não depende de inspeção manual de imagens.

A sidebar tem altura limitada à área visível no desktop e rolagem vertical própria. O build de desktop (`index.html` com `src/styles.css`) não tem camada mobile: o template é o do desktop em qualquer largura, inclusive na vertical. O template Android (`npm run build:www`) é o `index.html` do PC mais a camada mobile: carrega `src/mobile.css` e os elementos que ela usa (botão de painéis, scrim e slot de mais ações). Também carrega `src/android/app-android.js` depois de `src/app.js`, que define o hook de salvamento nativo `commburnNativeShare` (Filesystem e Share do Capacitor), usado no lugar do download por blob, que a WebView não suporta. `src/android.css` não é carregado, e o PC carrega só `src/styles.css`. As camadas ficam junto às ferramentas: cada uma mostra um resumo e os controles de estado, enquanto os parâmetros editáveis aparecem na camada selecionada, agrupados por identificação, laser e trajetória.

Ferramentas e teclas são descritas pelo catálogo de `toolbar.js`. Mover, Tamanho, Girar e Distorcer ficam agrupados sob o botão "Transformar", com uma barra de modos; `M`, `S`, `R` e `W` trocam o modo. Mover, rotacionar e distorcer podem ser feitos arrastando o objeto; o inspetor permite valores precisos. O botão "Imã" (`src/ui/snap.js`) encaixa o arrasto na grade de 10 mm e nas bordas e centros de outros objetos, a 2 mm. O botão "Grade" desenha linhas da régua sobre o fundo do stage, sem alterar o documento. Alterações passam pela validação de `createDocument`. O histórico guarda snapshots de documento e descarta o ramo de refazer quando surge uma edição nova.

## Camadas e operações

`src/core/layers.js` valida operações, parâmetros métricos, enabled/visible/locked e cores de visualização. Um documento legado recebe uma camada padrão de gravação e seus objetos são associados a ela. Cada objeto tem `layerId`; referências inexistentes e ids duplicados são recusados.

Cada camada define `operation` (`engrave`, `cut` ou `fill`), `feedMmPerMinute`, `powerPercent`, `passes`, `fillSpacingMm`, `fillAlgorithm`, `objectOrder`, `enabled`, `visible` e `locked`. Avanço e espaçamento são mm/min e mm; potência é percentual e passes é inteiro. `fillAlgorithm` aceita horizontal serpentina, vertical serpentina, cruzado e horizontal unidirecional; `objectOrder` aceita ordem do documento, próximo objeto mais próximo ou centro para bordas. Os padrões antigos recebem horizontal serpentina e ordem do documento. Visibilidade afeta a visualização; `enabled` controla se a camada participa do envio à máquina; bloqueio impede transformar/remover objetos nela.

Preenchimentos vetoriais também incluem contornos internos, quadrados, zigue-zague e Hilbert. O espaçamento é em mm; nos quadrados define a distância entre centros, e o lado mede metade do espaçamento. Quando o padrão não atinge um objeto com área, o núcleo tenta novamente com espaçamento reduzido pela metade, até 0,05 mm (ou o espaçamento configurado, se menor); se ainda não o atingir, informa um erro. A configuração salva não muda, mas a densidade local pode aumentar: confira a prévia e a potência antes de enviar. As trajetórias são recortadas pela geometria e seus furos, com precisão de 0,000001 mm e limites de complexidade; projetos não são arredondados. O recorte e os contornos internos usam a biblioteca local Clipper2 (`clipper2-ts`, Boost Software License 1.0). Imagens raster continuam restritas aos modos de varredura. A prévia e o G-code usam o mesmo plano: padrões não garantem preenchimento sólido e podem exigir parâmetros diferentes de gravação.

O exportador SVG agrupa objetos em camadas, colore cada grupo e representa preenchimento com formas preenchidas. `planGrblJob` é a fonte comum de G-code e trajetória de prévia; `renderGrblJob` preserva a API textual do núcleo. O adaptador GRBL aceita retângulos e paths: gravação/corte percorrem contornos, número de passes e potência/avanço da camada; paths podem definir potência própria por segmento. Curvas são achatadas com tolerância métrica; preenchimento usa varreduras ou padrões recortados com espaçamento configurado e preserva furos. Saltos entre trajetórias são `G0` com `M5` (laser desligado); o primeiro deslocamento depende da posição real da cabeça. A exportação final disponível é G-code GRBL, não formato universal. O formato de edição `.cbj` (JSON puro; `.commburn.json` antigo continua aceito) usa `{ "format": "commburn-project", "version": 5, "units": "mm", "document": ... }`. `src/core/project-conversions.js` faz as conversões suportadas antes da validação por `createDocument`; consulte o [contrato do formato](./PROJECT_FORMAT.md) e seus testes obrigatórios de preservação. O adaptador limita a quantidade de linhas e recusa tipos/transformações que não preserva. Não assuma que todas as máquinas usam o mesmo `$30`, material ou parâmetros de laser.

Após parar um trabalho, um reset sem confirmação de estado ocioso bloqueia novos envios nessa conexão. A interface orienta verificar a máquina e desconectar; após desconectar, a busca mostra todas as portas encontradas em uma lista separada, sem apagar o caminho digitado manualmente. Desconectar não confirma que a máquina parou e não substitui a parada de emergência física.

O seletor de origem do trabalho fica imediatamente antes do painel de jog, junto aos controles da máquina. As setas XY movem a cabeça na direção visual da área de trabalho; o sinal X/Y mostrado em cada botão é recalculado a partir da origem selecionada pelo mesmo `machineFrame` usado no plano GRBL. Z continua usando os sentidos explícitos Z+/Z−. O painel mostra eixos somente quando o GRBL informa curso e avanço máximo por eixo; quando nenhum está disponível, explica as configurações necessárias. A checklist fica antes dos botões, que só são habilitados após a confirmação e usam o destaque laranja da marca. A ativação visual acompanha o estado real `disabled` do controle.

A visualização de um trabalho em andamento pode ser fechada e reaberta pela ação junto aos controles da máquina. Enquanto estiver fechada, o progresso continua sendo acompanhado; ao reabrir, a linha do tempo mantém a posição de revisão ou acompanha o ponto ao vivo. Se a sessão não tiver o plano original, a interface avisa em vez de mostrar uma prévia diferente como se fosse o trabalho em execução.

## Ajuda e atalhos

`shortcuts.js` define teclas globais e `tooltips.js` associa descrições às ferramentas e controles. Campos de entrada, área de texto, seletores e diálogos mantêm o comportamento nativo do teclado. A lista de atalhos é produzida a partir do catálogo de ferramentas, evitando cópias de nomes/teclas.

Atalhos:

| Tecla | Ação |
|---|---|
| `V` | Selecionar |
| `M` | Mover |
| `S` | Redimensionar (alças da caixa) |
| `E` | Editar |
| `R` | Rotacionar |
| `W` | Distorcer |
| `Ctrl+C` | Copiar seleção |
| `Ctrl+V` | Colar na camada ativa |
| `Delete` | Remover seleção (inclusive múltipla) |
| `Ctrl+D` | Duplicar seleção (inclusive múltipla) |
| `Ctrl+Z` / `Ctrl+Y` | Desfazer / refazer |
| `Ctrl+Shift+Z` | Refazer |
| `Ctrl+S` | Exportar SVG |
| `Ctrl+Enter` | Criar texto |
| `Escape` | Voltar a selecionar e limpar seleção |
| `?` | Abrir ajuda de atalhos |

## Modo de apresentação

O botão **Apresentação** inicia uma demonstração automática em sete etapas. Cada etapa é composta por subetapas que usam os campos e botões reais do editor: digitação nos campos (largura, altura, texto, posição), escolha de fonte e tipo de forma, cliques em **Adicionar forma**, **Adicionar texto** e **Prévia**, e a simulação do percurso. Um ponteiro animado (`mouse-cursor-presentation.svg`) mostra o controle de cada subetapa, e a linha de subetapa descreve a ação atual. A pessoa pode pausar, retomar ou reiniciar. O roteiro usa as rotinas normais do editor em um documento temporário, não envia comandos ao hardware e restaura o documento, os campos, a seleção e a ferramenta anteriores ao sair. O texto usa a mesma geometria de strokes na edição e no plano simulado.

## Extensibilidade de interface

Seções do HTML identificam sua responsabilidade por `data-ui-module` e pontos de composição por `data-extension-slot`. Os slots atuais são `toolbar-tools`, `document-settings`, `coordinate-settings`, `layers`, `object-creation`, `object-inspector`, `canvas-header` e `canvas`.

Esses atributos são pontos de extensão nomeados. O host local de plugins API v1 existe apenas nas versões desktop empacotadas: carrega um `plugin.mjs` por plugin, instalado em `app.getPath("userData")/plugins/<id>/`, e só registra elementos nesses slots. `npm start` não carrega plugins. O módulo executa com o acesso do renderer, sem sandbox; não use plugins remotos e instale somente código local revisado. Desde `0.1.2`, o core é AGPL-3.0-only; plugins independentes podem manter licenças permissivas, como MIT, conforme `LICENSE-PLUGINS`, sem relicenciar o core. Extensões de geometria devem usar `context.document.addElement`, que valida pelo núcleo, e não alterar HTML interno de outra ferramenta para parecer integrada.

## Guia para novas mudanças

1. Defina a geometria e as regras no núcleo sem dependência visual.
2. Acrescente validação explícita e teste os limites métricos e transformações.
3. Faça a UI apenas capturar intenção e exibir/editar os valores do modelo.
4. Registre uma nova ferramenta no catálogo; derive dela rótulos, atalho, tooltip e estado ativo.
5. Integre o módulo em um slot nomeado e documente API, acessibilidade e suporte dos exportadores.
6. Não afirme que CLI, IA, SVG ou máquina suporta um tipo até que o adaptador correspondente preserve corretamente a geometria.
