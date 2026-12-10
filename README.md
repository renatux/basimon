# Basimon

Indicador de CPU, memória e rede na barra superior do GNOME Shell, com
barras de progresso em gradiente (verde → amarelo → vermelho) e taxas de
upload/download em tempo real.

## Visual

```
CPU: 12% [■■░░░░░░] | ↑4KB/s
MEM: 18% [■■░░░░░░] | ↓4KB/s
```

- Barra de uso de CPU e memória, com cor que muda conforme o percentual
  (verde abaixo de 50%, amarelo entre 50-80%, vermelho acima de 80%).
- Taxa de upload/download da rede em tempo real.
- Uptime, memória detalhada e totais de rede desde o boot no menu
  suspenso do indicador.
- Tamanho da fonte configurável nas preferências.

## Instalação

### Via extensions.gnome.org

(link quando publicado)

### Manual

```sh
git clone https://github.com/renatux/basimon.git
cd basimon
glib-compile-schemas schemas/
cp -r . ~/.local/share/gnome-shell/extensions/basimon@renato.dev/
```

Depois faça logout/login (ou `Alt+F2` → `r` no X11) e ative em
`gnome-extensions enable basimon@renato.dev` ou pelo app Extensões.

## Desenvolvimento

- `extension.js` — lógica do indicador (lê `/proc/stat`, `/proc/meminfo`,
  `/proc/net/dev`, `/proc/uptime` a cada 1s).
- `prefs.js` — janela de preferências (GTK4/Adwaita), tamanho de fonte.
- `schemas/` — GSettings schema; recompile com `glib-compile-schemas
  schemas/` sempre que o `.gschema.xml` mudar.

Depois de editar o código instalado, `gnome-extensions disable/enable` nem
sempre recarrega o módulo JS de verdade — às vezes só um logout/login
real aplica a mudança.

## Origem

Começou como um fork local de
[CMUD, de sonichy](https://github.com/sonichy/GNOME_extension/tree/master/CMUD%40sonichy),
mas o indicador foi reescrito e reinterpretado (barras de gradiente,
layout de duas linhas, preferências de fonte, larguras adaptativas)
a ponto de não compartilhar mais código com o original.

## Licença

GPL-3.0 — ver [LICENSE](LICENSE).
