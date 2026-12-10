import GLib from "gi://GLib";
import Gio from "gi://Gio";
import St from 'gi://St';
import Clutter from "gi://Clutter";
import GObject from 'gi://GObject';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

// Barra de progresso em gradiente verde→amarelo→vermelho. Desenha só a
// fatia do gradiente até o percentual atual (nunca o gradiente inteiro
// com uma máscara translúcida por cima — isso faz a barra parecer sempre
// cheia, porque uma cor translúcida tinge o que está atrás em vez de
// escondê-lo).
const TRACK_EMPTY_COLOR = 'rgba(255,255,255,0.14)';
const COLOR_GREEN = '#2ecc71';
const COLOR_YELLOW = '#f1c40f';
const COLOR_RED = '#e74c3c';
const THRESHOLD_YELLOW = 50;
const THRESHOLD_RED = 80;
const DEFAULT_FONT_SIZE_EM = 0.65; // fonte compacta pensada pra caber em 2 linhas no painel
const BAR_WIDTH = 30;
const BAR_HEIGHT = 8;
const POLL_SECONDS = 1;
const PERCENT_LABEL_WIDTH = 22; // largura fixa do "NN%", senão o painel inteiro "pula" a cada tick (medido: "100%" em Noto Mono ~21px no tamanho padrão)

function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)];
}

function rgbToHex(rgb) {
    return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function lerpColor(c1, c2, t) {
    const a = hexToRgb(c1);
    const b = hexToRgb(c2);
    const tt = Math.max(0, Math.min(1, t));
    return rgbToHex(a.map((v, i) => v + (b[i] - v) * tt));
}

function levelColorFor(percent) {
    if (percent >= THRESHOLD_RED)
        return COLOR_RED;
    if (percent >= THRESHOLD_YELLOW)
        return COLOR_YELLOW;
    return COLOR_GREEN;
}

const UsageBar = GObject.registerClass(
class UsageBar extends St.Widget {
    _init(width, height = 10) {
        super._init({
            style: `width: ${width}px; height: ${height}px; border-radius: ${height / 2}px;`,
            layout_manager: new Clutter.FixedLayout(),
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: false,
        });
        this._width = width;
        this._height = height;
        this._half = width / 2;

        this._segLow = new St.Widget({});
        this._segLow.set_position(0, 0);
        this.add_child(this._segLow);

        this._segHigh = new St.Widget({});
        this._segHigh.set_position(this._half, 0);
        this.add_child(this._segHigh);

        this._track = new St.Widget({});
        this.add_child(this._track);

        this.setPercent(0);
    }

    setPercent(percent) {
        const p = Math.max(0, Math.min(100, percent ?? 0));
        const fillW = Math.round((this._width * p) / 100);
        const half = this._half;

        if (fillW <= half) {
            const t = half > 0 ? fillW / half : 0;
            const endColor = lerpColor(COLOR_GREEN, COLOR_YELLOW, t);
            this._segLow.set_style(
                `width: ${fillW}px; height: ${this._height}px; background-gradient-direction: horizontal; background-gradient-start: ${COLOR_GREEN}; background-gradient-end: ${endColor};`
            );
            this._segHigh.set_style(`width: 0px; height: ${this._height}px;`);
        } else {
            const highW = fillW - half;
            const highTotal = this._width - half;
            const t = highTotal > 0 ? highW / highTotal : 0;
            const endColor = lerpColor(COLOR_YELLOW, COLOR_RED, t);
            this._segLow.set_style(
                `width: ${half}px; height: ${this._height}px; background-gradient-direction: horizontal; background-gradient-start: ${COLOR_GREEN}; background-gradient-end: ${COLOR_YELLOW};`
            );
            this._segHigh.set_style(
                `width: ${highW}px; height: ${this._height}px; background-gradient-direction: horizontal; background-gradient-start: ${COLOR_YELLOW}; background-gradient-end: ${endColor};`
            );
        }

        const trackW = Math.max(0, this._width - fillW);
        this._track.set_position(fillW, 0);
        this._track.set_style(`width: ${trackW}px; height: ${this._height}px; background-color: ${TRACK_EMPTY_COLOR};`);
    }
});

// Formata bytes/segundo de forma compacta (ex.: "1.2MB/s", "340KB/s").
function formatRate(bytesPerSec) {
    const b = Math.max(0, bytesPerSec);
    if (b > 999 * 1024 * 1024)
        return (b / (1024 * 1024 * 1024)).toFixed(1) + 'GB/s';
    if (b > 999 * 1024)
        return (b / (1024 * 1024)).toFixed(1) + 'MB/s';
    if (b > 999)
        return (b / 1024).toFixed(0) + 'KB/s';
    return Math.round(b) + 'B/s';
}

function formatBytes(b) {
    if (b > 999 * 1024 * 1024)
        return (b / (1024 * 1024 * 1024)).toFixed(2) + 'GB';
    if (b > 999 * 1024)
        return (b / (1024 * 1024)).toFixed(1) + 'MB';
    if (b > 999)
        return (b / 1024).toFixed(0) + 'KB';
    return Math.round(b) + 'B';
}

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, extension.metadata.name, false);
        this._extension = extension;
        this._settings = extension.getSettings();
        this._fontSizeEm = this._settings.get_double('font-size-em') || DEFAULT_FONT_SIZE_EM;

        // O tema aplica padding padrão em TODO PanelMenu.Button (via as
        // propriedades CSS "-natural-hpadding"/"-minimum-hpadding", ex.
        // 12px de cada lado no WhiteSur-Dark) — bem maior que o conteúdo
        // real do indicador. Reduz pro mínimo que ainda dá uma margem de
        // clique confortável.
        this.set_style('-natural-hpadding: 3px; -minimum-hpadding: 3px;');

        // Estado acumulado entre leituras (bytes/jiffies totais, pra
        // calcular a diferença desde o último tick de 1s).
        this._db0 = 0;
        this._ub0 = 0;
        this._tt0 = 0;
        this._idle0 = 0;

        // Largura FIXA (nunca recalculada por tick, nunca encolhe nem
        // cresce) dos labels de taxa de rede — pedido explícito do
        // usuário depois de ver por vídeo que QUALQUER recálculo ao vivo
        // (mesmo com folga de só 1 caractere) move o ícone/indicador
        // vizinho sempre que a taxa muda de quantidade de dígitos (ex.:
        // "3KB/s" → "17KB/s"). Dimensionada pra cobrir uma carga real de
        // rede (confirmado por teste com download real batendo quase
        // 16MB/s facilmente — "999KB/s" como teto era baixo demais pra
        // uso comum), medida ao vivo com Pango em _applyFontSize(). Mesma
        // largura pras duas linhas. `clip_to_allocation: true` no label
        // (ver mais abaixo) garante que, mesmo num pico acima disso, o
        // texto corta em vez de transbordar e empurrar o que vem antes.
        this._rateLabelWidth = 0;
        this._rateMeasureLabel = new St.Label({text: ''});

        // Altura real do painel, direto da API do GNOME Shell — nada de
        // adivinhar por pixel. O bloco de 2 linhas é travado dentro dela
        // (clip_to_allocation) pra nunca vazar pra fora da faixa escura
        // do painel, não importa o tamanho de fonte escolhido nas
        // preferências.
        const panelHeight = Main.panel.height;

        const panelBox = new St.BoxLayout({
            vertical: true,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: false,
            clip_to_allocation: true,
            style: `spacing: 0px; height: ${panelHeight}px;`,
        });

        // Linha 1: CPU: NN% [barra] | Upload
        this._cpuTag = new St.Label({text: 'CPU:', y_align: Clutter.ActorAlign.CENTER});
        this._cpuPercentLabel = new St.Label({text: '--%', y_align: Clutter.ActorAlign.CENTER});
        this._cpuBar = new UsageBar(BAR_WIDTH, BAR_HEIGHT);
        this._cpuSep = new St.Label({text: '|', y_align: Clutter.ActorAlign.CENTER});
        this._uploadLabel = new St.Label({text: '↑ 0B/s', y_align: Clutter.ActorAlign.CENTER, clip_to_allocation: true});

        const cpuRow = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER, y_expand: false, clip_to_allocation: true, style: 'spacing: 2px;'});
        cpuRow.add_child(this._cpuTag);
        cpuRow.add_child(this._cpuPercentLabel);
        cpuRow.add_child(this._cpuBar);
        cpuRow.add_child(this._cpuSep);
        cpuRow.add_child(this._uploadLabel);

        // Linha 2: MEM: NN% [barra] | Download
        this._memTag = new St.Label({text: 'MEM:', y_align: Clutter.ActorAlign.CENTER});
        this._memPercentLabel = new St.Label({text: '--%', y_align: Clutter.ActorAlign.CENTER});
        this._memBar = new UsageBar(BAR_WIDTH, BAR_HEIGHT);
        this._memSep = new St.Label({text: '|', y_align: Clutter.ActorAlign.CENTER});
        this._downloadLabel = new St.Label({text: '↓ 0B/s', y_align: Clutter.ActorAlign.CENTER, clip_to_allocation: true});

        const memRow = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER, y_expand: false, clip_to_allocation: true, style: 'spacing: 2px;'});
        memRow.add_child(this._memTag);
        memRow.add_child(this._memPercentLabel);
        memRow.add_child(this._memBar);
        memRow.add_child(this._memSep);
        memRow.add_child(this._downloadLabel);

        panelBox.add_child(cpuRow);
        panelBox.add_child(memRow);
        this.add_child(panelBox);

        this._applyFontSize();
        this._buildMenu();

        this._settingsChangedId = this._settings.connect('changed::font-size-em', () => {
            this._fontSizeEm = this._settings.get_double('font-size-em') || DEFAULT_FONT_SIZE_EM;
            this._applyFontSize();
        });

        this._refresh();
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, POLL_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Reaplica o tamanho de fonte em todos os rótulos, preservando as
    // demais propriedades de estilo de cada um (largura fixa, opacidade,
    // margens, cor do percentual). Chamado na construção e sempre que a
    // preferência muda.
    _applyFontSize() {
        const em = this._fontSizeEm;
        this._cpuTag.set_style(`opacity: 0.7; font-size: ${em}em; font-family: 'Noto Mono', monospace; margin-right: 1px;`);
        this._cpuSep.set_style(`opacity: 0.4; font-size: ${em}em; margin: 0 2px;`);
        this._memTag.set_style(`opacity: 0.7; font-size: ${em}em; font-family: 'Noto Mono', monospace; margin-right: 1px;`);
        this._memSep.set_style(`opacity: 0.4; font-size: ${em}em; margin: 0 2px;`);
        // Tamanho de fonte mudou: remede a largura fixa do cenário comum
        // ("99.9MB/s", cobre tráfego de rede real moderno — não o antigo
        // "999KB/s", baixo demais) nesse novo tamanho, com Pango de
        // verdade (não estimativa), e usa o mesmo valor fixo pras duas
        // linhas — upload e download, sem exceção, sem recálculo por
        // tick.
        this._rateMeasureLabel.set_style(`font-size: ${em}em;`);
        this._rateMeasureLabel.text = '↑ 99.9MB/s';
        this._rateMeasureLabel.ensure_style();
        const [, worstCaseW] = this._rateMeasureLabel.get_preferred_width(-1);
        this._rateLabelWidth = Math.ceil(worstCaseW) + 1; // +1px de folga de arredondamento
        this._uploadLabel.set_style(`font-size: ${em}em; width: ${this._rateLabelWidth}px; text-align: left;`);
        this._downloadLabel.set_style(`font-size: ${em}em; width: ${this._rateLabelWidth}px; text-align: left;`);
        // Os labels de percentual têm a cor recalculada em _refresh(), mas
        // precisam de um estilo inicial aqui pra não ficarem sem largura
        // fixa antes do primeiro tick.
        this._cpuPercentLabel.set_style(`font-size: ${em}em; font-family: 'Noto Mono', monospace; margin-right: 2px; width: ${PERCENT_LABEL_WIDTH}px; text-align: right;`);
        this._memPercentLabel.set_style(`font-size: ${em}em; font-family: 'Noto Mono', monospace; margin-right: 2px; width: ${PERCENT_LABEL_WIDTH}px; text-align: right;`);
    }

    _buildMenu() {
        const header = new PopupMenu.PopupMenuItem('CPU, memória e rede', {reactive: false, can_focus: false});
        header.label.style = 'font-weight: bold;';
        this.menu.addMenuItem(header);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._uptimeItem = new PopupMenu.PopupMenuItem('Uptime: --', {reactive: false, can_focus: false});
        this.menu.addMenuItem(this._uptimeItem);

        this._memDetailItem = new PopupMenu.PopupMenuItem('Memória: --', {reactive: false, can_focus: false});
        this.menu.addMenuItem(this._memDetailItem);

        this._netTotalItem = new PopupMenu.PopupMenuItem('Total desde o boot: --', {reactive: false, can_focus: false});
        this.menu.addMenuItem(this._netTotalItem);

        const prefsItem = new PopupMenu.PopupMenuItem('Preferências');
        prefsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addMenuItem(prefsItem);
    }

    _uptime() {
        try {
            const file = Gio.File.new_for_path('/proc/uptime');
            const [, contents] = file.load_contents(null);
            const t = new TextDecoder('utf-8').decode(contents).split(' ');
            const tt = Number(t[0]);
            const d = Math.floor(tt / 86400);
            const h = Math.floor((tt - d * 86400) / 3600);
            const m = Math.floor((tt - d * 86400 - h * 3600) / 60);
            return `${d}d ${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
        } catch (e) {
            return '--';
        }
    }

    _net() {
        const file = Gio.File.new_for_path('/proc/net/dev');
        const [, contents] = file.load_contents(null);
        const lines = new TextDecoder('utf-8').decode(contents).trim().split('\n');
        let db = 0, ub = 0;
        for (let i = 2; i < lines.length; i++) {
            const la = lines[i].trim().split(/\s+/);
            db += Number(la[1]);
            ub += Number(la[9]);
        }
        const dbs = this._db0 ? Math.max(0, db - this._db0) : 0;
        const ubs = this._ub0 ? Math.max(0, ub - this._ub0) : 0;
        this._db0 = db;
        this._ub0 = ub;
        return {db, ub, dbs, ubs};
    }

    _mem() {
        const file = Gio.File.new_for_path('/proc/meminfo');
        const [, contents] = file.load_contents(null);
        const s = new TextDecoder('utf-8').decode(contents).split('\n');
        const mt = Number(s[0].split(/\s+/)[1]);
        const ma = Number(s[2].split(/\s+/)[1]);
        const mu = mt - ma;
        const percent = mt > 0 ? Math.round((mu / mt) * 100) : 0;
        return {percent, usedKb: mu, totalKb: mt};
    }

    _cpu() {
        const file = Gio.File.new_for_path('/proc/stat');
        const [, contents] = file.load_contents(null);
        const ca = new TextDecoder('utf-8').decode(contents).split('\n')[0].split(/\s+/);
        let tt = 0;
        for (let i = 1; i < ca.length; i++)
            tt += Number(ca[i]);
        const idle = Number(ca[4]);
        const deltaTotal = tt - this._tt0;
        const percent = (this._tt0 && deltaTotal > 0)
            ? Math.max(0, Math.min(100, Math.round(((deltaTotal - (idle - this._idle0)) * 100) / deltaTotal)))
            : 0;
        this._tt0 = tt;
        this._idle0 = idle;
        return percent;
    }

    _refresh() {
        const net = this._net();
        const mem = this._mem();
        const cpuPercent = this._cpu();
        const em = this._fontSizeEm;

        this._cpuPercentLabel.text = `${cpuPercent}%`;
        this._cpuPercentLabel.set_style(`font-size: ${em}em; font-family: 'Noto Mono', monospace; margin-right: 2px; width: ${PERCENT_LABEL_WIDTH}px; text-align: right; color: ${levelColorFor(cpuPercent)};`);
        this._cpuBar.setPercent(cpuPercent);
        // Largura fixa (this._rateLabelWidth, calculada uma vez em
        // _applyFontSize() pro cenário comum "999KB/s") — nunca
        // recalculada por tick, pra garantir zero movimento do que vem
        // depois (ícones do sistema), por pedido explícito do usuário
        // após confirmar por vídeo que qualquer recálculo ao vivo (mesmo
        // com folga pequena) movia o indicador vizinho.
        this._uploadLabel.text = `↑ ${formatRate(net.ubs)}`;
        this._uploadLabel.set_style(`font-size: ${em}em; width: ${this._rateLabelWidth}px; text-align: left;`);

        this._memPercentLabel.text = `${mem.percent}%`;
        this._memPercentLabel.set_style(`font-size: ${em}em; font-family: 'Noto Mono', monospace; margin-right: 2px; width: ${PERCENT_LABEL_WIDTH}px; text-align: right; color: ${levelColorFor(mem.percent)};`);
        this._memBar.setPercent(mem.percent);
        this._downloadLabel.text = `↓ ${formatRate(net.dbs)}`;
        this._downloadLabel.set_style(`font-size: ${em}em; width: ${this._rateLabelWidth}px; text-align: left;`);

        this._uptimeItem.label.text = `Uptime: ${this._uptime()}`;
        this._memDetailItem.label.text = `Memória: ${formatBytes(mem.usedKb * 1024)} / ${formatBytes(mem.totalKb * 1024)}`;
        this._netTotalItem.label.text = `Total desde o boot: ↑${formatBytes(net.ub)} ↓${formatBytes(net.db)}`;
    }

    destroy() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        this._settings = null;
        if (this._rateMeasureLabel) {
            this._rateMeasureLabel.destroy();
            this._rateMeasureLabel = null;
        }
        super.destroy();
    }
});

export default class BasimonExtension extends Extension {
    enable() {
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
