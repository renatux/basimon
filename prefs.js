import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class BasimonPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: 'Basimon',
            description: 'Layout fixo: "CPU: NN% [barra] | ↑taxa" na primeira linha e "MEM: NN% [barra] | ↓taxa" na segunda. Uptime, memória detalhada e totais de rede ficam no menu suspenso do indicador.',
        });
        page.add(group);

        const row = new Adw.ActionRow({
            title: 'Tamanho da fonte no painel',
            subtitle: 'Afeta o texto de CPU/MEM e upload/download. Padrão: 0.65.',
        });
        group.add(row);

        const spin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                lower: 0.4,
                upper: 1.3,
                step_increment: 0.05,
                page_increment: 0.1,
                value: settings.get_double('font-size-em'),
            }),
            digits: 2,
            valign: Gtk.Align.CENTER,
        });
        settings.bind('font-size-em', spin, 'value', Gio.SettingsBindFlags.DEFAULT);

        row.add_suffix(spin);
        row.activatable_widget = spin;

        window.add(page);
    }
}
