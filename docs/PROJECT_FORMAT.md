# Formato de projeto editável

## Versão atual

O envelope persistido é JSON UTF-8 no formato `commburn-project`. A versão 5 acrescenta `stretchX` aos textos, para esticar a largura dos glifos independentemente da altura:

```json
{
  "format": "commburn-project",
  "version": 5,
  "units": "mm",
  "document": {}
}
```

A extensão padrão é `.cbj`. Arquivos `.commburn.json` e `.json` antigos continuam sendo importados; o nome do arquivo não altera o conteúdo. No app desktop, abrir um `.cbj` pelo sistema carrega o projeto (em nova aba se houver trabalho não salvo).

A versão do formato editável é independente da versão do aplicativo em `package.json`. O modelo dentro de `document` continua sendo validado por `createDocument`; coordenadas, dimensões, fontes, camadas e objetos conservam seus valores e identificadores.

A ordem do array `document.layers` é significativa: ela define a ordem de exibição dos grupos SVG e a ordem em que as camadas habilitadas entram no plano de trabalho da máquina. A UI permite reordenar a lista sem alterar os objetos nem seus `layerId`; `objectOrder` é uma regra distinta que ordena objetos dentro de cada camada. Reordenar usa o array já persistido e não requer mudança de schema.

## Conversões

`src/core/project-conversions.js` contém as conversões entre versões. `parseProject` converte para a versão atual antes de validar e criar o modelo. Cada conversão precisa avançar exatamente uma versão. Versões futuras ou envelopes desconhecidos são recusados sem tentar adivinhar, descartar ou regravar seus dados.

A conversão v1→v2 acrescenta `units: "mm"` ao envelope. Não transforma nem arredonda a geometria. A fixture v1 em `tests/fixtures/project-v1.json` é o contrato de compatibilidade para arquivos já existentes.

A conversão v2→v3 apenas avança a versão. Textos antigos não têm `fontWeight` nem `fontStyle`; eles são lidos como `normal`, então a aparência não muda. A fixture v2 está em `tests/fixtures/project-v2.json`.

A conversão v3→v4 apenas avança a versão: algoritmos existentes mantêm seus valores e comportamento. A fixture v3 está em `tests/fixtures/project-v3.json`.

A conversão v4→v5 apenas avança a versão. Textos antigos não têm `stretchX`; eles são lidos como `1`, a proporção própria da fonte, então a aparência não muda. `fontSizeMm` continua sendo a altura do em. `stretchX` é adimensional, finito e maior que zero, e multiplica a largura dos glifos em torno do ponto de ancoragem, antes de rotação e inclinação. A fixture v4 está em `tests/fixtures/project-v4.json`.

## Tolerâncias por versão e diálogo de correção

O registro `PROJECT_VERSION_TOLERANCES` em `src/core/project-conversions.js` declara o que cada versão publicada tolera que a atual não tolera (v1 sem `units`, v2 sem peso/estilo de texto, v3 sem algoritmos de padrão, v4 sem esticamento horizontal de texto). `inspectProjectSource` lista as correções conhecidas, uma por passo de versão, sem carregar nada; a UI mostra essas correções num diálogo e só carrega após o usuário aceitar — cancelar não altera o documento atual nem o arquivo. Arquivo na versão atual não tem correções e abre como sempre. Desvio fora do registro não é tolerado: unidade declarada diferente de `mm`, por exemplo, é recusada em qualquer versão em vez de reinterpretada, assim como versões futuras. Nova tolerância só entra com a versão que a introduziu, sua conversão e sua entrada no registro.

## TABUS

- **TABU:** alterar, remover, renomear ou reinterpretar campos/valores persistidos sem incrementar a versão do formato e escrever uma conversão explícita de cada versão anterior.
- **TABU:** descartar propriedades desconhecidas, objetos, camadas, ids, ordem, transforms, cores, fontes ou dados incorporados para conseguir carregar um arquivo.
- **TABU:** converter silenciosamente vetor em bitmap, substituir texto por uma fonte de sistema, arredondar medidas ou mudar a aparência durante uma migração.
- **TABU:** sobrescrever o arquivo original durante a conversão. A carga normaliza em memória; a gravação acontece somente por uma ação explícita de salvar/exportar.
- **TABU:** aceitar uma versão futura como se fosse a versão atual. Recusar com erro específico é mais seguro do que corromper o documento.

Se uma propriedade antiga não puder ser representada sem perda, a conversão deve preservar o objeto original como referência editável/visual quando isso for seguro ou recusar a conversão com um erro específico. Nunca alegar conversão fiel se a aparência ou a geometria mudou.

## Testes obrigatórios por versão

Para cada versão publicada, mantenha uma fixture imutável do envelope antigo e teste:

- parsing, migração de cada versão suportada e rejeição explícita de versões futuras;
- igualdade do modelo normalizado antes/depois, incluindo dimensões, origem, ordem, ids, camadas, estilos e dados incorporados;
- igualdade de `renderSvg` antes/depois para geometrias visuais representáveis;
- round-trip da versão atual (`parseProject(serializeProject(document))`);
- importação/exportação pela UI ou CLI quando o fluxo correspondente mudar.

Atualizações do schema só estão completas quando todas as fixtures e `npm test` passam. Conversões que intencionalmente mudam aparência precisam de uma decisão explícita, descrição do impacto e teste de diferença aprovado; não podem ser uma consequência incidental da migração.
