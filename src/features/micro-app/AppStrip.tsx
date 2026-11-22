import { Image } from 'expo-image';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { shellRequest } from '../shared-webview/shellRpc';
import { t } from '../../ui/i18n';
import { pressed, spacing, typography, type Colors } from '../../ui/tokens';
import { getMicroAppWindow, openedMicroApps, openMicroApp } from './registry';

/** 网页 microapp/switcher.ts 的 SwitcherApp */
export interface StripApp {
  name: string;
  id: string;
  key: string;
  title: string;
  icon: string;
  running: boolean;
}

/** 等网页回列表的上限：超时只列原生这边打开着的 */
const LOAD_TIMEOUT = 1000;
const ICON = 50;

/**
 * 应用条的列表（见 bridge.md「应用条」）：原生报打开着的应用，网页补最近打开的和图标；网页没回时只列打开着的
 */
export async function loadStripApps(current: string): Promise<StripApp[]> {
  const wins = openedMicroApps()
    .filter((win) => win.name !== current)
    .map((win) => ({ win, lastOpenAt: win.parked ? win.parkedAt : Date.now() }));
  const running = wins.map(({ win, lastOpenAt }) => ({ name: win.name, title: win.info.title, lastOpenAt }));
  try {
    return await shellRequest<StripApp[]>('microApp.switcher', { current, running }, LOAD_TIMEOUT);
  } catch {
    return wins
      .sort((a, b) => b.lastOpenAt - a.lastOpenAt)
      .map(({ win }) => ({ name: win.name, id: '', key: '', title: win.info.title, icon: win.info.icon, running: true }));
  }
}

/** 正在运行的原生切回（后台的恢复、页面栈里的回到它），其他交给网页重新打开 */
function launch(app: StripApp) {
  const win = app.running ? getMicroAppWindow(app.name) : undefined;
  if (win) void openMicroApp(win.info);
  else if (app.id) shellRequest('microApp.open', { id: app.id, key: app.key }).catch(() => {});
}

/**
 * 胶囊「···」面板顶部的应用条（同网页手机端 AppSwitcher）：上面「最近应用」小字，一行横划，50 图标每格 71 宽（同面板宫格），下面写名称，绿点 = 正在运行
 */
export function AppStrip({ apps, colors, select }: { apps: StripApp[]; colors: Colors; select: (action: () => void) => void }) {
  return (
    <View>
      <Text style={[styles.label, { color: colors.text3 }]}>{t('最近应用')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {apps.map((app) => (
          <Pressable
            key={app.name}
            accessibilityLabel={app.title}
            style={({ pressed: down }) => [styles.item, down && { opacity: pressed.iconOpacity }]}
            onPress={() => select(() => launch(app))}
          >
            <View>
              <Image source={app.icon || undefined} style={styles.icon} contentFit="contain" />
              {app.running && <View style={[styles.dot, { backgroundColor: colors.online, borderColor: colors.surface }]} />}
            </View>
            <Text style={[styles.name, { color: colors.text2 }]} numberOfLines={1}>{app.title}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={[styles.separator, { backgroundColor: colors.separator }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...typography.caption, paddingHorizontal: 18, paddingTop: 6 },
  row: { paddingHorizontal: 7.5, paddingTop: spacing.md, paddingBottom: spacing.xl },
  item: { width: 71, alignItems: 'center', gap: 10 },
  icon: { width: ICON, height: ICON },
  // 同网页 size-2 + ring-2：绿色 8，描边 2 画在外面（RN 边框画在里面，所以外框 12、往外多挪 2）
  dot: { position: 'absolute', right: -4, bottom: -4, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  name: { fontSize: 11, lineHeight: 14, maxWidth: '100%', paddingHorizontal: 2 },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: 18 },
});
