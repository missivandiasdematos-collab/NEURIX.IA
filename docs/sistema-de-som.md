# Sistema de som do NEURYX.IA

Tudo é **sintetizado na hora via Web Audio API** (`src/lib/sound.ts`) — nenhum
arquivo de áudio externo, nenhum download, funciona offline. Os sons são
curtos, sutis e pensados para um app de trading onde o foco é o gráfico.

## Princípios (pesquisados em UX sound design)
- **Som informa, não pune.** Erro é um "thunk" grave e macio, nunca um buzzer.
- **Peso do som = peso da ação.** Clique é um blip de ~45ms; sinal é um arpejo.
- **Tudo < 0.5s, ganho ≤ 0.14.** Sutil de verdade, calibrado para ficar por baixo.
- **Variação por disparo.** Detune e ganho mudam alguns % a cada toque — nada de
  repetição robótica idêntica.
- **Nada de som em digitação, hover ou scroll.** Só em ações reais.
- **Mute global persistido** (`neuryx:sound`), botão no topo, `aria-pressed`.
- **Respeita `prefers-reduced-motion`**: sem preferência salva, começa mudo.
- **Autoplay policy:** o AudioContext só nasce/resume num gesto real do usuário.
- **Aba oculta pausa o pad** de analisando; ao voltar, ele retoma.

## Mapa de sons
| Evento | Som | Por quê |
|---|---|---|
| Clique em botão/aba/link | blip 1700→1250Hz, 45ms | feedback tátil, neutro |
| Toggle ligar | duas notas 880→1318Hz | ascendente = ligou |
| Toggle desligar | duas notas 1318→880Hz | descendente = desligou |
| **Sinal COMPRA** | arpejo **ascendente** E5-G#5-B5 | positivo, resolvido, verde |
| **Sinal VENDA** | arpejo **descendente** B5-G#5-E5 | mesma família, direção oposta |
| **NAO FAZER NADA** | tom neutro 440+220Hz | calmo, sem resolver |
| Modo Descrição concluiu | duas notas 659→880Hz | "pronto", sem sinal de trade |
| **Analisando** | pad 110Hz+quinta, respiração 0.25Hz + tick 520Hz a cada 1.6s | ambiente suave que não resolve; tick acompanha as mensagens do pipeline |
| Login OK / teste de IAs OK | 523→784Hz | confirmação ascendente |
| Erro (imagem, análise, login) | dois thunks 196→130 / 147→110Hz | grave, macio, informa |
| Vision ligar | glide 320→920Hz | "subindo" |
| Vision desligar | glide 920→320Hz | "descendo" |
| Feedback "Acertou" | 740→1108Hz | mini celebração |
| Feedback "Errou" | 330→260Hz | neutro, sem punir |

## Compra vs Venda
Os dois usam **as mesmas três notas** (E5, G#5, B5 — tríade de Mi maior), só que
em ordens opostas: COMPRA sobe, VENDA desce. Assim soam como "irmãos" — você
distingue a direção pelo contorno, não por um timbre estranho. O teste
`CUE_SPECS: compra e venda sao espelhados` garante isso.

## O que NÃO tem som (de propósito)
- Digitar nos campos de ativo/timeframe.
- Passar o mouse (hover).
- Rolar a página.
- Qualquer coisa antes do primeiro gesto do usuário (autoplay).

## Arquivos
- `src/lib/sound.ts` — engine + `CUE_SPECS` (fonte única de verdade).
- `src/main.tsx` — `initSoundSystem()` (listeners globais).
- `src/components/deriv/DerivShell.tsx` — botão de mute + hooks de análise/sinal/feedback/vision.
- `src/components/AccessGate.tsx` — som de login OK/erro.
- `tests/sound.test.ts` — 10 testes (limites, espelhamento, no-op em Node, preferências).
