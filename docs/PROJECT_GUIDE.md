# CommBurn — guia inicial do projeto

## Visão

Um editor vetorial simples e acolhedor para preparar trabalhos de gravação e corte a laser. A interface deve privilegiar ações visíveis, menus curtos, ícones com cores funcionais e edição de texto compreensível para iniciantes. Este documento é um rascunho orientador, não uma promessa de compatibilidade universal com máquinas.

## Princípios do produto

- **Métrico por padrão:** milímetros são a unidade canônica para dimensões, posições e tamanho de texto; não arredondar silenciosamente.
- **Coordenadas explícitas:** origem e sentido dos eixos são escolhas do usuário, sem depender de sensores.
- **Uma única lógica:** interface, CLI, IA e plugins usam o mesmo núcleo de documentos.
- **Localização consistente:** UI, CLI, core e plugins usam locales explícitos e catálogos; idioma nunca altera dados métricos, documentos ou protocolos.
- **Ações descobríveis:** controles comuns ficam visíveis e rotulados; não exigir conhecimento legado.
- **Compatibilidade progressiva:** começar com SVG e adicionar formatos e máquinas através de adaptadores testáveis.
- **Compatibilidade sem perda:** mudanças em projetos editáveis exigem versionamento, conversões explícitas e testes que provem preservação do modelo e da aparência. Veja o [contrato do formato](./PROJECT_FORMAT.md).
- **TABU:** nunca rasterizar, arredondar, descartar ou reinterpretar conteúdo salvo para contornar incompatibilidade; preserve como referência ou recuse com erro específico.
- **Licenças separadas:** desde `0.1.2`, o núcleo usa GNU AGPL-3.0-only; plugins independentes podem manter licenças permissivas, como MIT, conforme [LICENSE-PLUGINS](../LICENSE-PLUGINS), sem relicenciar o núcleo.

## Rascunho funcional atual

O protótipo em `index.html` permite definir a área em mm, alternar orientação, escolher o canto de origem, criar/editar texto e formas e converter SVGs compatíveis em vetores editáveis por cor ou na camada atual. A edição e importação raster usam o componente local MIT `@jodit/image-editor` para recorte, redimensionamento, rotação, filtros e ajuste de tons; a imagem final é incorporada como PNG e dimensionada em mm. A conversão de imagem usa ImageTracerJS local para criar regiões vetoriais sólidas; cada região é um path independente, e o usuário pode incluir ou excluir cores antes de aplicar. A prévia preserva as cores originais; no editor, preenchimento e borda usam sempre a cor atual da camada. A borda pode ser desativada e sua espessura é configurável em mm. O resultado permanece na camada atual, sem criar camadas por cor. A seleção aceita Shift+clique e caixa de seleção; mover, redimensionar, duplicar, copiar/colar e remover atuam sobre grupos selecionados. Objetos copiados podem ser colados na camada ativa; camadas podem ser reordenadas por controles de subir/descer, e duplicadas com sua configuração e objetos. A ordem da lista define a ordem de execução das camadas. A sidebar rola dentro da altura visível da tela. Ferramentas de seleção, mover, editar, redimensionar, rotacionar e distorcer compartilham o modelo e a conversão mm/SVG. A prévia GRBL exibe trajetórias de trabalho e saltos rápidos com o laser desligado; o simulador mostra esses movimentos à medida que cada comando é confirmado, sem acionar hardware. O servidor local opcional abre portas seriais para controladores compatíveis com GRBL e envia retângulos ou paths sem transformação depois de confirmação explícita. O guia da [arquitetura da interface](./UI_ARCHITECTURE.md) documenta módulos, réguas, atalhos, importação segura e slots de extensão.

## Estrutura planejada

- `src/core/`: modelo de documento, validação, geometria e exportadores sem dependência de UI.
- `src/`: interface web estática que chama o núcleo compartilhado.
- `cli/`: comandos para automação local e agentes de IA, usando o mesmo contrato JSON.
- Plugins desktop locais são carregados de `app.getPath("userData")/plugins/`; o editor web não carrega código externo. Consulte o contrato de plugins para o manifesto/API e os limites de confiança.
- `docs/`: contratos públicos, decisões e guia de evolução.
- `tests/`: testes de unidade e integração para resultados determinísticos.

## Etapas sugeridas

1. **Rascunho:** editor SVG básico, valores métricos, edição de texto, coordenadas manuais, exportação e testes.
2. **Documentos:** desfazer/refazer, salvamento de projeto, seleção/manipulação avançada e importação controlada.
3. **Máquinas:** o primeiro adaptador GRBL comunica pela biblioteca MIT `serialport`; adicionar outros protocolos apenas com testes em equipamento. Operação exige confirmação e valores de avanço/potência informados para a máquina pelo usuário.
4. **Extensões:** API v1 de plugins desktop locais implementada; localização via catálogos locais e `context.i18n` está disponível. Permissões adicionais e isolamento seguem como trabalho futuro.
5. **Internacionalização:** suporte inicial a inglês e português brasileiro está implementado na UI, CLI, erros selecionados e plugins desktop. A cobertura completa de strings e erros permanece em andamento; consulte o [plano de internacionalização](./INTERNATIONALIZATION_PLAN.md).
6. **Robustez:** testes em diferentes tamanhos de tela, acessibilidade, arquivos grandes e matrizes de equipamentos suportadas.

## Máquinas e segurança

O envio direto é experimental e suporta somente firmware compatível com o protocolo serial GRBL. Retângulos, paths vetoriais editáveis sem transformação e texto são processados; o editor usa elementos `<text>` SVG nativos com o nome da fonte do sistema e não incorpora arquivos de fonte na exportação. O GRBL extrai contornos das fontes DejaVu incluídas (`sans-serif`, `serif`, `monospace`) e, em navegadores com acesso às fontes (Chrome e Edge), das fontes de sistema instaladas neste computador: o arquivo é lido localmente, com permissão, e enviado ao servidor só durante o job, sem ser gravado no projeto. Fontes de sistema sem arquivo legível (outro navegador, permissão negada ou estilo não instalado) são recusadas explicitamente pelo GRBL, assim como caracteres sem glifo. `fill` aplica algoritmo e espaçamento da camada, enquanto `engrave` e `cut` percorrem contornos. Imagens raster precisam de vetorização local; SVG visual é preservado como referência e não é rasterizado para criar trajetórias. Para obter trajetórias de um SVG, reimporte o arquivo em modo editável por cor ou camada. Elipses, linhas e formas transformadas são recusadas pelo GRBL. A prévia agrupa visualmente as trajetórias para reduzir o custo de renderização. A estimativa usa avanços, aceleração, limites dos eixos e desvios de junção lidos da controladora, ou limites simulados identificados na interface quando indisponíveis; inclui deslocamentos conhecidos e supõe parada entre trajetórias. Em modo absoluto o deslocamento inicial é desconhecido e não entra na estimativa. Comunicação, pausas, ajustes de velocidade e outros atrasos não são incluídos. Não é controle universal, não configura limites, não detecta sensores e não substitui proteções físicas, intertravamentos ou parada de emergência. Confirme a origem, os limites e os parâmetros do controlador; faça primeiro ensaio sem material e com o laser desativado. O botão de pausa envia feed hold, não é parada de emergência.

Ao parar um trabalho, o programa aguarda o feed hold terminar, envia o reset GRBL e só libera outro trabalho após a controladora informar `Idle`. Se não houver confirmação ou houver alarme, verifique a máquina e reconecte antes de tentar novamente. A parada pelo software também não substitui a parada de emergência física.

O movimento manual usa passos métricos de 0,1, 1, 10 ou 100 mm e avanço inicial de 500 mm/min. O seletor da origem do trabalho fica junto ao pad de jog: as setas movem a cabeça na direção correspondente da área de trabalho, e os sinais X/Y exibidos são compensados conforme a origem selecionada, usando o mesmo referencial do plano GRBL. Z mantém os sentidos explícitos Z+/Z−. X, Y e Z só ficam disponíveis quando a controladora informa tanto o curso (`$130`–`$132`) quanto a velocidade máxima (`$110`–`$112`) daquele eixo; o avanço solicitado não pode exceder esse limite. Se nenhum eixo estiver configurado, o painel informa quais configurações GRBL faltam. A checklist de segurança aparece antes dos controles e precisa ser marcada para habilitar o movimento; os botões disponíveis ficam destacados em laranja e usam o jog incremental do GRBL. Confirme a orientação com um passo curto e a área livre antes de deslocamentos maiores. Durante um trabalho é possível criar e alternar abas: o trabalho já enviado continua com o documento capturado no início, e fechar abas permanece bloqueado até ele terminar.

Em “Posição atual do laser”, o ponto escolhido do desenho fica na posição física da cabeça: o G-code usa `G91` para deslocamentos relativos e volta a `G90` ao final, sem alterar o zero do controlador. O CommBurn não consulta a posição para isso; verifique manualmente se toda a trajetória cabe na máquina a partir da posição escolhida.

Na escolha de potência, M4 usa o ajuste dinâmico do firmware e o envio real exige leitura bem-sucedida de `$32=1`; o simulador e a exportação offline não verificam uma controladora real. M3 usa potência constante e pode deixar o laser ligado mesmo parado. Confira o firmware e as proteções físicas antes de usar qualquer modo. O CommBurn não modifica `$32`.

Use `npm install`, depois `npm start`, e abra `http://127.0.0.1:4173` para disponibilizar a API serial apenas no dispositivo local. Se a lista automática de portas não funcionar no seu sistema, informe o caminho da porta manualmente (por exemplo, `/dev/ttyACM0` ou `COM3`). A velocidade serial pode ser escolhida manualmente ou detectada entre valores comuns por uma consulta de estado GRBL sem movimento; se não houver resposta, escolha o valor indicado pelo fabricante. Ao conectar, o CommBurn também tenta ler `$30` para preencher a escala de potência. O envio requer checklist explícito e aceita texto, retângulos e paths vetoriais sem transformação dentro da área do documento. O texto usa contornos das fontes DejaVu incluídas (genéricas) e obedece à operação da camada: preenchimento usa o algoritmo configurado; gravação e corte percorrem os contornos. Imagens raster podem ser convertidas em paths; SVG visual não é convertido por rastreamento raster e precisa ser reimportado em modo vetorial para gerar trajetórias. Avanço, potência, passes, algoritmo de preenchimento e ordem dos objetos vêm das camadas; paths vetoriais podem sobrescrever potência por objeto. A escala `S` (`$30`) e o modo laser dinâmico GRBL (`$32=1`) precisam estar configurados corretamente na máquina. O CommBurn não altera configurações do controlador.

## Fora do escopo inicial

Compatibilidade universal, descoberta automática por sensores, formatos proprietários não documentados, deformação livre por malha e execução de plugins remotos ou não confiáveis. Plugins desktop locais executam sem isolamento e só devem ser instalados após revisão. O controle direto existente é apenas experimental para GRBL e exige testes com equipamento real.

## Uso local

- Executar `npm start` e abrir `http://127.0.0.1:4173` para usar a interface com acesso serial local.
- Executar `./restart-server.sh` para reiniciar o servidor local e validar que o processo correto está atendendo a porta.
- Abrir `index.html` em um navegador moderno para experimentar o editor sem conexão serial.
- Executar testes com `npm test`.
- Instalar o Chromium de teste com `npx playwright install --only-shell chromium` e executar `npm run test:browser` para a integração da interface; no Linux, instale as dependências do navegador se necessário com `npx playwright install-deps chromium`.
- Converter um documento JSON para SVG: `node cli/commburn.mjs entrada.json saida.svg`.

Consulte [o contrato de CLI e plugins](./PLUGIN_CLI_CONTRACT.md).
