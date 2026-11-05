import * as Haptics from 'expo-haptics';
import { CalendarClock, PencilLine, Trash2, UserRound } from 'lucide-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';

import { t } from '../../ui/i18n';
import { showInputModal } from '../../ui/InputModal';
import type { Colors } from '../../ui/tokens';
import { ActionMenu, type MenuItem, type MenuRequest, type Rect } from '../dialog/ActionMenu';
import { addForm, useAddForm, type DraftSubtask } from './addForm';
import { taskAddApi, type TaskTemplate } from './api';
import { CONFIRM_TEXTS, confirmAlert } from './confirm';
import { PLACE_PICKER_TEXTS, PlacePicker } from './PlacePicker';
import { MEMBER_LIMIT, MemberSheet, PROPS_TEXTS } from './TaskProps';
import { TaskTimeSheet } from './TaskTimeSheet';
import { TEMPLATE_SHEET_TEXTS, TemplateSheet } from './TemplateSheet';
import { ConflictSheet, type ConflictPrompt } from './useTimesChange';

export const ADD_PICKER_TEXTS = [
  ...PROPS_TEXTS, ...PLACE_PICKER_TEXTS, ...TEMPLATE_SHEET_TEXTS, ...CONFIRM_TEXTS,
  '(*)天', '无时间限制', '修改名称', '删除', '当前已有修改的内容，是否要覆盖？',
] as const;

export const NAME_MAX = 255;

type Sheet =
  | { kind: 'place' | 'owners' | 'assists' | 'visibility' | 'time' | 'templates' }
  | { kind: 'subOwner' | 'subTime'; key: number };

/**
 * 新建任务的选择弹窗与菜单（半屏与整页共用）：项目与列表、负责人、协助人员、计划时间、优先级、可见性、模板、子任务、时间冲突
 * 返回打开它们的方法与要渲染的 element
 */
export function useAddPickers(colors: Colors) {
  const form = useAddForm();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [conflict, setConflict] = useState<ConflictPrompt | null>(null);
  // 菜单：每次打开换个 key
  const [menu, setMenu] = useState<{ key: number; request: MenuRequest } | null>(null);
  const menuSeq = useRef(0);

  const openMenu = useCallback((anchor: Rect, items: MenuItem[] | MenuItem[][]) => {
    Haptics.selectionAsync().catch(() => {});
    const groups = Array.isArray(items[0]) ? items as MenuItem[][] : [items as MenuItem[]];
    setMenu({ key: ++menuSeq.current, request: { anchor, align: 'left', inset: anchor.x, groups } });
  }, []);

  const close = () => setSheet(null);
  const open = (kind: 'place' | 'owners' | 'assists' | 'time' | 'templates') => setSheet({ kind });

  const pressTime = (anchor: Rect) => {
    if (!(form.times.start > 0)) {
      setSheet({ kind: 'time' });
      return;
    }
    openMenu(anchor, [
      [{ key: 'edit', label: t('修改时间'), icon: PencilLine, onPress: () => setSheet({ kind: 'time' }) }],
      [{ key: 'clear', label: t('清除时间'), icon: Trash2, danger: true, onPress: () => addForm.update({ times: { start: 0, end: 0 } }) }],
    ]);
  };

  const pressPriority = (anchor: Rect) => {
    openMenu(anchor, form.priorities.map((item) => ({
      key: String(item.level),
      label: `${item.name} · ${item.days > 0 ? t('(*)天', item.days) : t('无时间限制')}`,
      dot: item.color,
      checked: item.level === form.priority?.level,
      onPress: () => addForm.setPriority(item),
    })));
  };

  const pressVisibility = (anchor: Rect) => {
    openMenu(anchor, [
      ...[1, 2].map((value) => ({
        key: String(value),
        label: t(value === 1 ? '项目人员' : '任务人员'),
        checked: form.visibility === value,
        onPress: () => addForm.update({ visibility: value }),
      })),
      { key: '3', label: t('指定成员'), checked: form.visibility === 3, onPress: () => setSheet({ kind: 'visibility' }) },
    ]);
  };

  const pressSubtask = (item: DraftSubtask, anchor: Rect) => {
    openMenu(anchor, [
      [
        {
          key: 'rename', label: t('修改名称'), icon: PencilLine, onPress: () => showInputModal({
            title: t('修改名称'),
            value: item.name,
            maxLength: NAME_MAX,
            onOk: (value) => {
              if (!value.trim()) return Promise.reject(new Error(''));
              addForm.updateSubtask(item.key, { name: value.trim() });
              return Promise.resolve();
            },
          }),
        },
        { key: 'owner', label: t('修改负责人'), icon: UserRound, onPress: () => setSheet({ kind: 'subOwner', key: item.key }) },
        { key: 'time', label: t('计划时间'), icon: CalendarClock, onPress: () => setSheet({ kind: 'subTime', key: item.key }) },
      ],
      [{ key: 'remove', label: t('删除'), icon: Trash2, danger: true, onPress: () => addForm.removeSubtask(item.key) }],
    ]);
  };

  /** 套用模板：名称或描述改过（且不为空）先确认覆盖 */
  const pickTemplate = (template: TaskTemplate) => {
    const { name, content, baseline } = addForm.get();
    const changed = (name !== baseline.name && name !== '') || (content !== baseline.content && content !== '');
    (changed ? confirmAlert({ title: template.name, message: t('当前已有修改的内容，是否要覆盖？') }) : Promise.resolve())
      .then(() => addForm.applyTemplate(template), () => {});
  };

  /** 负责人在这段时间里已有任务：列出来让用户决定是否继续 */
  const checkConflicts = useCallback((owners: number[], start: number, end: number) => (
    taskAddApi.conflicts(owners, start, end).then(({ list, users }) => {
      if (list.length === 0) return undefined;
      return new Promise<void>((resolve, reject) => {
        setConflict({ list, users: Object.fromEntries(users.map((user) => [user.userid, user])), resolve, reject });
      });
    })
  ), []);

  const { init, place, members } = form;
  const projectId = place?.projectId ?? 0;
  const memberLoader = () => (members?.projectId === projectId ? Promise.resolve(members.list) : taskAddApi.members(projectId));
  const editing = sheet && (sheet.kind === 'subOwner' || sheet.kind === 'subTime') ? form.subtasks.find((item) => item.key === sheet.key) : undefined;
  // 弹窗的 onSubmit：改完表单即关闭
  const apply = (fn: () => void) => {
    fn();
    return Promise.resolve();
  };

  let element: ReactNode = null;
  if (init && place) {
    element = (
      <>
        {sheet?.kind === 'place' && <PlacePicker selected={place} colors={colors} onPick={addForm.setPlace} onClose={close} />}
        {sheet?.kind === 'owners' && (
          <MemberSheet
            members={memberLoader}
            title={t('修改负责人')}
            initial={form.owners}
            limit={MEMBER_LIMIT}
            colors={colors}
            onSubmit={(list) => apply(() => addForm.setOwners(list))}
            onClose={close}
          />
        )}
        {sheet?.kind === 'assists' && (
          <MemberSheet
            members={memberLoader}
            title={t('修改协助人员')}
            initial={form.assists}
            limit={MEMBER_LIMIT}
            colors={colors}
            onSubmit={(list) => apply(() => addForm.setAssists(list))}
            onClose={close}
          />
        )}
        {sheet?.kind === 'visibility' && (
          <MemberSheet
            members={memberLoader}
            title={t('选择指定人员')}
            initial={form.visibilityUsers}
            required
            colors={colors}
            onSubmit={(list) => apply(() => addForm.update({ visibilityUsers: list, visibility: 3 }))}
            onClose={close}
          />
        )}
        {sheet?.kind === 'time' && (
          <TaskTimeSheet
            title={t('计划时间')}
            start={form.times.start}
            end={form.times.end}
            defaultTime={init.defaultTime}
            language={init.language}
            clearable={form.times.start > 0}
            colors={colors}
            onSubmit={(range) => apply(() => addForm.update({ times: range }))}
            onClose={close}
          />
        )}
        {sheet?.kind === 'templates' && (
          <TemplateSheet projectId={projectId} selected={form.templateId} colors={colors} onPick={pickTemplate} onClose={close} />
        )}
        {sheet?.kind === 'subOwner' && editing && (
          <MemberSheet
            members={memberLoader}
            title={t('修改负责人')}
            initial={editing.owner ? [editing.owner] : []}
            single
            colors={colors}
            onSubmit={(list) => apply(() => addForm.updateSubtask(editing.key, { owner: list[0] ?? 0 }))}
            onClose={close}
          />
        )}
        {sheet?.kind === 'subTime' && editing && (
          <TaskTimeSheet
            title={t('计划时间')}
            start={editing.start}
            end={editing.end}
            defaultTime={init.defaultTime}
            language={init.language}
            clearable={editing.start > 0}
            colors={colors}
            onSubmit={(range) => apply(() => addForm.updateSubtask(editing.key, range))}
            onClose={close}
          />
        )}
        {conflict && (
          <ConflictSheet
            prompt={conflict}
            colors={colors}
            onContinue={() => conflict.resolve()}
            onClose={() => {
              conflict.reject(new Error(''));
              setConflict(null);
            }}
          />
        )}
        {menu && <ActionMenu key={menu.key} request={menu.request} colors={colors} onClose={() => setMenu(null)} />}
      </>
    );
  }

  return { open, pressTime, pressPriority, pressVisibility, pressSubtask, pickTemplate, checkConflicts, element };
}
