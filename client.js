/**
 * Browser half of `dsh-compact`.
 *
 * Карточка в списке плагинов (Настройки → Плагины): выбор сессии, размер
 * выжимки в символах, кнопка «Сжать» и предпросмотр готового Markdown.
 * Вся тяжёлая работа — на host-части через `/api/dsh-compact/*`; браузер
 * только показывает результат, чтобы не тащить распаковку журнала в страницу.
 *
 * Страница открыта по умолчанию и оформлена в едином стиле DSH; шеврон в
 * шапке сворачивает её до одной строки. Тот же экран регистрируется как
 * собственная панель в левой меню (`main` + `sidebar.panellist`, ключ
 * `plugin-compact`): клик по иконке открывает настройки, а не страницу
 * плагин-менеджера.
 */
window.__ModuleLoader__.load({
  id: 'dsh-compact',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement

    const NS = 'dshCompact'
    const STATE_PATH = '/api/dsh-compact/state'
    const PREVIEW_PATH = '/api/dsh-compact/preview'
    const DIGEST_PATH = '/api/dsh-compact/digest'
    const EXPORT_PATH = '/api/dsh-compact/export'
    const DISK_PATH = '/api/dsh-compact/disk'
    const DEFAULT_BUDGET = 10000
    /** Страницы плагина: вкладки одной страницы, у каждой свой результат. */
    const TABS = [
      { key: 'compress', labelKey: 'tabCompress', titleKey: 'tabCompressTitle', icon: '🗜️' },
      { key: 'digest', labelKey: 'tabDigest', titleKey: 'tabDigestTitle', icon: '🗓️' },
      { key: 'export', labelKey: 'tabExport', titleKey: 'tabExportTitle', icon: '📄' },
      { key: 'disk', labelKey: 'tabDisk', titleKey: 'tabDiskTitle', icon: '💽' },
    ]
    /** Периоды дайджеста: те же ключи, что принимает host-часть. */
    const PERIODS = [
      { key: 'today', labelKey: 'periodToday', titleKey: 'periodTodayTitle' },
      { key: 'yesterday', labelKey: 'periodYesterday', titleKey: 'periodYesterdayTitle' },
      { key: '7d', labelKey: 'periodWeek', titleKey: 'periodWeekTitle' },
    ]
    /**
     * Панель в левой панели: ключ `main` и id строки `sidebar.panellist`
     * совпадают (`plugin-compact`) — хост открывает страницу по этому id.
     * `PANEL_ORDER` — позиция в общем списке панелей «Оформления интерфейса»
     * (20 + индекс: карточки 0, сжатие 1, ревью 2, …).
     */
    const PANEL_ID = 'plugin-compact'
    const PANEL_EMOJI = '🗜️'
    const PANEL_ORDER = 21
    /**
     * id плагина в состоянии видимости панелей: его ведёт «Оформление
     * интерфейса» (`dsh-polish`) в localStorage. Пока состояния нет или оно
     * битое, панель считаем закреплённой — так же, как в настройках оформления.
     */
    const PANEL_STATE_ID = 'compact'
    const PANEL_STATE_KEY = 'dsh-polish:panel-visibility'
    const PANELS_CHANGED_EVENT = 'dsh-polish:panels-changed'

    const en = {
      title: 'Dialog compaction',
      panelSubtitle: 'Compress a long dialog locally.',
      heading: 'Dialog compaction',
      hint: 'Builds a short extractive summary of a session log — locally, without a neural network and without network requests.',
      hintDigest: 'Digest: sessions of the period with their outcomes, spending and subagents — locally, without network.',
      hintExport: 'Full Markdown export of a session: messages, outcomes, attachments and files.',
      hintDisk: 'Disk hygiene: sizes of the sync mirror, quarantine, sessions, attachments and backups. Read-only.',
      open: 'Open',
      collapse: 'Collapse',
      sessionLabel: 'Session',
      sessionLatest: 'latest',
      untitled: 'Untitled session',
      budgetLabel: 'Summary size (characters)',
      budgetHint: 'From {min} to {max}. Default is 10000.',
      autoSaveHint: 'Two .md files are saved automatically to Downloads: for the specified limit and for 200 000 characters.',
      savedFiles: 'Saved to Downloads: {files}',
      saveLabel: 'Save to a file',
      compress: 'Compact',
      compressing: 'Compacting…',
      resultLabel: 'Summary preview',
      resultEmpty: 'Choose a session and press “Compact”.',
      counters: 'was {before} characters → now {after} characters',
      reduction: '{percent}% shorter',
      copy: 'Copy',
      copied: 'Summary copied to the clipboard',
      copyFailed: 'Could not copy to the clipboard — select the text manually.',
      savedTo: 'Saved: {path}',
      loading: 'Loading sessions…',
      sessionsEmpty: 'No sessions yet — start a conversation.',
      noZstd: 'The session journal cannot be read in this build.',
      errorState: 'Could not load the session list',
      errorPreview: 'Could not build the summary',
      errorNetwork: 'Host part did not respond: {message}',
      journal: 'Journal: {path}',
      refresh: 'Refresh',
      refreshTitle: 'Refresh the session list and reset the previous summary',
      sessionTitle: 'Choose a session to compact',
      budgetTitle: 'Summary size in characters',
      saveFileTitle: 'Save the summary to a file',
      compressTitle: 'Build the summary of the selected session',
      copyTitle: 'Copy the summary to the clipboard',
      settingsLabel: 'Parameters',
      advancedTitle: 'More',
      advancedHint: 'Summary format and service details are folded here; the session and the Compact button stay on top.',
      statusIdle: 'Ready',
      statusReady: 'Summary ready',
      statusError: 'Error',
      statusBusy: 'Working…',
      sessionsEmptyHint: 'Run a session and it appears in the list.',
      tabsLabel: 'Sections',
      tabCompress: 'Compact',
      tabDigest: 'Digest',
      tabExport: 'Export',
      tabDisk: 'Disk',
      tabCompressTitle: 'Compact one session into a short summary',
      tabDigestTitle: 'Sessions and spending for a period',
      tabExportTitle: 'Full session export to Markdown',
      tabDiskTitle: 'Disk usage report (read-only)',
      periodLabel: 'Period',
      periodToday: 'Today',
      periodTodayTitle: 'Digest for today',
      periodYesterday: 'Yesterday',
      periodYesterdayTitle: 'Digest for yesterday',
      periodWeek: '7 days',
      periodWeekTitle: 'Digest for the last 7 days',
      digestBuild: 'Build digest',
      digestBuilding: 'Building…',
      digestLabel: 'Digest',
      digestEmpty: 'Choose a period and press “Build digest”.',
      digestCopyTitle: 'Copy the digest as Markdown',
      digestCopied: 'Digest copied to the clipboard',
      digestError: 'Could not build the digest',
      digestBuildTitle: 'Collect sessions, spend and subagents for the period',
      digestSessions: 'Sessions',
      digestSubagents: 'Subagents',
      digestSpend: 'Spending',
      digestDuration: 'Active time',
      digestSource: 'Spending from the Expenses history, read-only.',
      digestSourceSessions: 'Sessions that were active during the period.',
      digestSourceSummary: 'Outcome lines taken from the local compact summary.',
      digestSourceSpend: 'Spending from the Expenses history — read-only.',
      digestSourceSubagents: 'Subagent sessions are counted separately.',
      digestSourceUnavailable: 'Expenses data is unavailable, so the spending section is skipped.',
      digestSpendUnavailable: 'Spending: no data available.',
      statusReadyDigest: 'Digest ready',
      statusReadyExport: 'Export ready',
      statusReadyDisk: 'Report ready',
      exportLabel: 'Session export',
      exportResultLabel: 'Export preview',
      exportHint: 'Full Markdown: title, date, messages, summaries and attachment names. Download the file or copy it.',
      exportBuild: 'Build Markdown',
      exportBuilding: 'Building…',
      exportEmpty: 'Choose a session and press “Build Markdown”.',
      exportDownload: 'Download .md',
      exportDownloadTitle: 'Download the session Markdown file',
      exportCopyTitle: 'Copy the full session Markdown',
      exportCopied: 'Export copied to the clipboard',
      exportDownloaded: 'Markdown file saved via the browser',
      exportDownloadFailed: 'Could not save the file — the browser blocked the download.',
      exportSize: '{chars} characters · {bytes}',
      exportTruncated: 'Export shortened: {shown} of {total} messages shown.',
      exportBuildTitle: 'Collect the full session Markdown',
      exportError: 'Could not build the export',
      diskLabel: 'Disk hygiene',
      diskBuild: 'Refresh report',
      diskBuilding: 'Counting…',
      diskHint: 'The report only reads sizes: nothing is deleted or moved.',
      diskEmpty: 'Press “Refresh report” to measure the occupied space.',
      diskTotal: 'Total',
      diskAreas: 'Areas',
      diskTop: 'Top 10 largest files',
      diskRecommendations: 'Recommendations',
      diskReadonly: 'read-only',
      diskFiles: '{count} files',
      diskFilesTotal: 'Files',
      diskMissing: 'missing',
      diskGenerated: 'Report from {time}',
      diskTopEmpty: 'No large files found.',
      diskError: 'Could not build the disk report',
      diskNoAreas: 'Nothing measured yet.',
    }
    const ru = {
      title: 'Сжатие диалога',
      panelSubtitle: 'Локальное сжатие длинного диалога.',
      heading: 'Сжатие диалога',
      hint: 'Строит короткую выжимку журнала сессии — локально, без нейросети и без сетевых запросов.',
      hintDigest: 'Дайджест дня: сессии периода с итогами, тратами и субагентами — локально, без сети.',
      hintExport: 'Полный экспорт сессии в Markdown: сообщения, итоги, вложения и файлы.',
      hintDisk: 'Гигиена диска: размеры зеркала, карантина, сессий, вложений и бэкапов. Только чтение.',
      open: 'Открыть',
      collapse: 'Свернуть',
      sessionLabel: 'Сессия',
      sessionLatest: 'последняя',
      untitled: 'Сессия без названия',
      budgetLabel: 'Размер выжимки (символы)',
      budgetHint: 'От {min} до {max}. По умолчанию 10 000.',
      autoSaveHint: 'Два файла .md автоматически сохраняются в Загрузки: на выбранный лимит и на 200 000 символов.',
      savedFiles: 'Сохранено в Загрузки: {files}',
      saveLabel: 'Сохранить в файл',
      compress: 'Сжать',
      compressing: 'Сжимаю…',
      resultLabel: 'Предпросмотр выжимки',
      resultEmpty: 'Выберите сессию и нажмите «Сжать».',
      counters: 'было {before} символов → стало {after} символов',
      reduction: 'короче на {percent}%',
      copy: 'Скопировать',
      copied: 'Выжимка скопирована в буфер обмена',
      copyFailed: 'Не удалось скопировать в буфер обмена — выделите текст вручную.',
      savedTo: 'Сохранено: {path}',
      loading: 'Загружаю список сессий…',
      sessionsEmpty: 'Сессий пока нет — начните диалог.',
      noZstd: 'Не удалось прочитать журнал сессий в этой сборке.',
      errorState: 'Не удалось загрузить список сессий',
      errorPreview: 'Не удалось построить выжимку',
      errorNetwork: 'Host-часть не ответила: {message}',
      journal: 'Журнал сессии',
      refresh: 'Обновить',
      refreshTitle: 'Обновить список сессий и сбросить прошлую выжимку',
      sessionTitle: 'Выберите сессию для сжатия',
      budgetTitle: 'Размер выжимки в символах',
      saveFileTitle: 'Сохранить выжимку в файл',
      compressTitle: 'Построить выжимку выбранной сессии',
      copyTitle: 'Скопировать выжимку в буфер обмена',
      settingsLabel: 'Параметры',
      advancedTitle: 'Дополнительно',
      advancedHint: 'Формат выжимки и служебные детали свёрнуты здесь; сессия и кнопка «Сжать» — на виду.',
      statusIdle: 'Готово',
      statusReady: 'Выжимка готова',
      statusError: 'Ошибка',
      statusBusy: 'Считаю…',
      sessionsEmptyHint: 'Запустите сессию — она появится в списке.',
      tabsLabel: 'Разделы',
      tabCompress: 'Сжатие',
      tabDigest: 'Дайджест',
      tabExport: 'Экспорт',
      tabDisk: 'Диск',
      tabCompressTitle: 'Сжать выбранную сессию в короткую выжимку',
      tabDigestTitle: 'Сводка по сессиям и тратам за период',
      tabExportTitle: 'Полный экспорт сессии в Markdown',
      tabDiskTitle: 'Отчёт по занятому месту (только чтение)',
      periodLabel: 'Период',
      periodToday: 'Сегодня',
      periodTodayTitle: 'Дайджест за сегодня',
      periodYesterday: 'Вчера',
      periodYesterdayTitle: 'Дайджест за вчера',
      periodWeek: '7 дней',
      periodWeekTitle: 'Дайджест за последние 7 дней',
      digestBuild: 'Собрать дайджест',
      digestBuilding: 'Собираю…',
      digestLabel: 'Дайджест',
      digestEmpty: 'Выберите период и нажмите «Собрать дайджест».',
      digestCopyTitle: 'Скопировать дайджест в Markdown',
      digestCopied: 'Дайджест скопирован в буфер обмена',
      digestError: 'Не удалось собрать дайджест',
      digestBuildTitle: 'Собрать сессии, траты и субагентов за период',
      digestSessions: 'Сессии',
      digestSubagents: 'Субагенты',
      digestSpend: 'Траты',
      digestDuration: 'В работе',
      digestSource: 'Траты — из истории «Расходов», только чтение.',
      digestSourceSessions: 'Сессии, активные в выбранном периоде.',
      digestSourceSummary: 'Итоги берутся из локальной выжимки dsh-compact.',
      digestSourceSpend: 'Траты — из истории «Расходов», только чтение.',
      digestSourceSubagents: 'Сессии субагентов считаются отдельной цифрой.',
      digestSourceUnavailable: 'Данных «Расходов» нет — раздел трат пропущен.',
      digestSpendUnavailable: 'Расходы: данных нет.',
      statusReadyDigest: 'Дайджест готов',
      statusReadyExport: 'Экспорт готов',
      statusReadyDisk: 'Отчёт готов',
      exportLabel: 'Экспорт сессии',
      exportResultLabel: 'Предпросмотр экспорта',
      exportHint: 'Полный Markdown: заголовок, дата, сообщения, итоги и имена вложений. Файл можно скачать или скопировать.',
      exportBuild: 'Собрать Markdown',
      exportBuilding: 'Собираю…',
      exportEmpty: 'Выберите сессию и нажмите «Собрать Markdown».',
      exportDownload: 'Скачать .md',
      exportDownloadTitle: 'Скачать Markdown-файл сессии',
      exportCopyTitle: 'Скопировать полный Markdown сессии',
      exportCopied: 'Экспорт скопирован в буфер обмена',
      exportDownloaded: 'Markdown-файл сохранён браузером',
      exportDownloadFailed: 'Не удалось сохранить файл — браузер заблокировал скачивание.',
      exportSize: '{chars} символов · {bytes}',
      exportTruncated: 'Экспорт сокращён: показаны {shown} из {total} сообщений.',
      exportBuildTitle: 'Собрать полный Markdown сессии',
      exportError: 'Не удалось собрать экспорт',
      diskLabel: 'Гигиена диска',
      diskBuild: 'Обновить отчёт',
      diskBuilding: 'Считаю…',
      diskHint: 'Отчёт только читает размеры: ничего не удаляется и не перемещается.',
      diskEmpty: 'Нажмите «Обновить отчёт», чтобы посчитать занятое место.',
      diskTotal: 'Всего',
      diskAreas: 'Области',
      diskTop: 'Топ-10 крупнейших файлов',
      diskRecommendations: 'Рекомендации',
      diskReadonly: 'только чтение',
      diskFiles: '{count} файлов',
      diskFilesTotal: 'Файлов',
      diskMissing: 'нет',
      diskGenerated: 'Отчёт от {time}',
      diskTopEmpty: 'Крупных файлов не найдено.',
      diskError: 'Не удалось собрать отчёт по диску',
      diskNoAreas: 'Пока ничего не посчитано.',
    }

    /**
     * Единая система кнопок плагина (спека `.tools/plugin-design-spec-v2.md`):
     * высота 36 px (маленькие в шапке — 32), padding 0 14, радиус 10,
     * шрифт 600 12.5, ширина — по тексту. Все варианты — только токены темы.
     *
     * primary — мягкая заливка brand + текст brand. Белый фон с белым текстом
     * запрещён: в тёмной теме brand-primary сам белый, поэтому старые
     * `button-primary-fill` + `label-primary-inverted` давали нечитаемый текст.
     */
    const BTN_BASE = {
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 36,
      padding: '0 14px',
      borderRadius: 10,
      fontFamily: 'inherit',
      fontSize: 12.5,
      fontWeight: 600,
      lineHeight: 1,
      whiteSpace: 'nowrap',
      cursor: 'pointer',
      transition: 'background-color .14s ease, border-color .14s ease, color .14s ease',
    }
    const BTN = {
      base: BTN_BASE,
      primary: {
        ...BTN_BASE,
        border: '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent)',
        color: 'var(--dsw-alias-brand-primary)',
      },
      secondary: {
        ...BTN_BASE,
        border: '1px solid var(--dsw-alias-border-l4)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
      },
      danger: {
        ...BTN_BASE,
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 50%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent)',
        color: 'var(--dsw-alias-state-error-primary)',
      },
      small: { ...BTN_BASE, height: 32, padding: '0 12px' },
      icon: {
        ...BTN_BASE,
        width: 32,
        height: 32,
        padding: 0,
        border: '1px solid var(--dsw-alias-border-l4)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
      },
    }

    const CHIP_BASE = {
      boxSizing: 'border-box',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 32,
      padding: '0 12px',
      borderRadius: 10,
      border: '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent)',
      background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent)',
      color: 'var(--dsw-alias-brand-primary)',
      fontSize: 12.5,
      fontWeight: 600,
      lineHeight: 1,
      whiteSpace: 'nowrap',
      flex: '0 0 auto',
      minWidth: 0,
    }
    const CHIP_TONES = {
      brand: {},
      ok: {
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 55%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent)',
        color: 'var(--dsw-alias-state-success-primary)',
      },
      warn: {
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)',
        color: 'var(--dsw-alias-state-warn-primary)',
      },
      error: {
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 55%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent)',
        color: 'var(--dsw-alias-state-error-primary)',
      },
      muted: {
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent)',
        color: 'var(--dsw-alias-label-secondary)',
      },
    }
    /** Статус-чип — как кнопка: 32 px в шапке, радиус 10, точка 6 px слева. */
    const chipStyle = (tone) => ({ ...CHIP_BASE, ...(CHIP_TONES[tone] ?? CHIP_TONES.brand) })
    const CHIP_DOT = { boxSizing: 'border-box', width: 6, height: 6, borderRadius: '50%', background: 'currentColor', flex: '0 0 auto' }

    /**
     * Страница плагина в едином стиле DSH: контент по центру (maxWidth 960),
     * шапка с иконкой и статусом, карточки-секции, адаптив в одну колонку.
     * Цвета — только токены темы; жёстких hex нет.
     */
    const UI = {
      page: {
        boxSizing: 'border-box',
        width: '100%',
        maxWidth: 960,
        margin: '0 auto',
        padding: '24px 28px 40px',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        fontSize: 13,
        lineHeight: 1.55,
        color: 'var(--dsw-alias-label-primary)',
        flex: '1 1 auto',
        minHeight: 0,
        maxHeight: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        overscrollBehavior: 'contain',
      },
      body: { display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 },
      head: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
      icon: {
        boxSizing: 'border-box',
        flex: '0 0 auto',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 52,
        height: 52,
        borderRadius: 14,
        fontSize: 26,
        lineHeight: 1,
        background: 'color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent)',
        border: '1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, transparent)',
      },
      headText: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 240px' },
      title: { margin: 0, fontSize: 20, fontWeight: 600, lineHeight: 1.25, color: 'var(--dsw-alias-label-primary)' },
      subtitle: {
        margin: 0,
        fontSize: 12.5,
        fontWeight: 400,
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-secondary)',
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        overflow: 'hidden',
        textAlign: 'justify',
        hyphens: 'auto',
      },
      headRight: { display: 'inline-flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flex: '0 0 auto', flexWrap: 'wrap', minWidth: 0 },
      refresh: { ...BTN.secondary, height: 32 },
      iconButton: { ...BTN.icon },
      card: {
        boxSizing: 'border-box',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 16,
        borderRadius: 14,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      sectionHead: { display: 'flex', alignItems: 'center', gap: 8 },
      bar: { flex: '0 0 auto', width: 3, height: 14, borderRadius: 2, background: 'var(--dsw-alias-brand-primary)' },
      sectionTitle: { margin: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.3, color: 'var(--dsw-alias-label-primary)' },
      grid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
        gap: 16,
        alignItems: 'stretch',
        minWidth: 0,
      },
      /**
       * Карточки-секции страницы: на широком окне — две колонки (параметры и
       * предпросмотр), на узком — одна. `auto-fit` сам схлопывает колонки;
       * явное правило для 900 px нужно, чтобы карточки не спорили с сеткой полей.
       */
      cardsGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))',
        gap: 16,
        alignItems: 'stretch',
        minWidth: 0,
      },
      field: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
      label: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      hint: { fontSize: 12, lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
      /** Длинный абзац: по ширине, с переносами — правило п.5 гайда. */
      paragraph: {
        fontSize: 12,
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-tertiary)',
        overflowWrap: 'anywhere',
        textAlign: 'justify',
        hyphens: 'auto',
      },
      input: {
        boxSizing: 'border-box',
        width: '100%',
        height: 34,
        padding: '0 10px',
        borderRadius: 9,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: 12.5,
      },
      select: {
        boxSizing: 'border-box',
        width: '100%',
        height: 34,
        padding: '0 8px',
        borderRadius: 9,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'inherit',
        font: 'inherit',
        fontSize: 12.5,
        colorScheme: 'inherit',
      },
      primary: { ...BTN.primary },
      secondary: { ...BTN.secondary },
      actions: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      counters: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 },
      pre: {
        margin: 0,
        boxSizing: 'border-box',
        width: '100%',
        padding: '12px 14px',
        borderRadius: 12,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
        fontSize: 12,
        lineHeight: 1.5,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        maxHeight: 340,
        overflow: 'auto',
      },
      checkboxRow: { display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12.5, color: 'var(--dsw-alias-label-secondary)' },
      empty: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: '24px 12px',
        textAlign: 'center',
      },
      emptyIcon: { fontSize: 32, lineHeight: 1 },
      emptyText: { fontSize: 12.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary)' },
      /** Вкладки-страницы: чипы 32/10, выбранная — мягкая заливка brand. */
      tabs: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 },
      tab: {
        ...BTN.secondary,
        height: 32,
        padding: '0 12px',
        gap: 6,
      },
      tabActive: {
        ...BTN.primary,
        height: 32,
        padding: '0 12px',
        gap: 6,
      },
      /** Строка области в отчёте по диску: имя, объём и полоса доли. */
      areaList: { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 },
      areaRow: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
      areaHead: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0, flexWrap: 'wrap' },
      areaName: { fontSize: 12.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', minWidth: 0, overflowWrap: 'anywhere' },
      areaBytes: { marginLeft: 'auto', fontSize: 12.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap' },
      barTrack: {
        width: '100%',
        height: 6,
        borderRadius: 3,
        background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent)',
        overflow: 'hidden',
      },
      barFill: { height: '100%', borderRadius: 3, background: 'var(--dsw-alias-brand-primary)', minWidth: 2 },
      list: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 },
      listItem: { fontSize: 12.5, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere', textAlign: 'justify', hyphens: 'auto' },
      metricValue: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
    }

    /** CSS, который нельзя задать inline: наведение, фокус, disabled и адаптив. */
    const PAGE_CSS = [
      // Сетка полей: auto-fit, на узком экране — одна колонка.
      '.dshcm-page-grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));align-items:stretch;}',
      // Кнопки — единая система: ширина по тексту, мягкие заливки из токенов.
      '.dshcm-page-primary,.dshcm-page-button,.dshcm-page-refresh,.dshcm-page-icon,.dshcm-page-chip,.dshcm-page-badge{flex:0 0 auto;min-width:0;}',
      '.dshcm-page-primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,transparent) !important;}',
      '.dshcm-page-button:hover:not(:disabled),.dshcm-page-refresh:hover:not(:disabled),.dshcm-page-icon:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover) !important;}',
      '.dshcm-page-primary:active:not(:disabled),.dshcm-page-button:active:not(:disabled){transform:translateY(1px);}',
      '.dshcm-page-field:focus-visible,.dshcm-page-primary:focus-visible,.dshcm-page-button:focus-visible,.dshcm-page-refresh:focus-visible,.dshcm-page-icon:focus-visible{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);outline-offset:1px;}',
      '.dshcm-page-primary:disabled,.dshcm-page-button:disabled,.dshcm-page-refresh:disabled{opacity:.55;cursor:default;}',
      // Адаптив: длинные строки переносятся, кнопки — в строку по тексту.
      '.dshcm-page{overflow-wrap:anywhere;box-sizing:border-box;width:100%;min-width:0;min-height:0;max-height:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;padding-bottom:40px;}',
      '.dshcm-page-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;margin-top:auto;}',
      '.dshcm-page-subtitle{text-align:justify;hyphens:auto;}',
      '.dshcm-page-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px;align-items:stretch;min-width:0;}',
      '@media (max-width: 900px){.dshcm-page{padding:20px 18px 36px !important;}.dshcm-page-grid{grid-template-columns:1fr !important;}.dshcm-page-cards{grid-template-columns:1fr !important;}}',
      '@media (max-width: 640px){.dshcm-page{padding:16px 14px 28px !important;}.dshcm-page-head{gap:10px;}.dshcm-page-head-right{flex:1 1 100% !important;margin-left:0 !important;}}',
      // Вкладки: как кнопки, hover и фокус — из общей системы плагина.
      '.dshcm-page-tabs{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;max-width:100%;}',
      '.dshcm-page-tab{flex:0 0 auto;min-width:0;}',
      '.dshcm-page-tab:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover) !important;}',
      '.dshcm-page-tab-active:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,transparent) !important;}',
      '.dshcm-page-tab:focus-visible{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);outline-offset:1px;}',
      '.dshcm-page-tab:disabled{opacity:.55;cursor:default;}',
      // «Дополнительно»: формат и служебные детали свёрнуты.
      '.dshcm-page-acc{display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-1);}',
      '.dshcm-page-acc-toggle{width:100%;justify-content:flex-start;gap:8px;text-align:left;}',
      '.dshcm-page-acc-toggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover) !important;}',
      '.dshcm-page-acc-body{display:flex;flex-direction:column;gap:10px;min-width:0;padding:0 16px 16px;border-top:.5px solid var(--dsw-alias-border-l1);padding-top:14px;}',
      '.dshcm-page-acc-body[hidden]{display:none;}',
      '@media (max-width: 480px){.dshcm-page-tabs{flex-wrap:wrap;}.dshcm-page-tab{flex:1 1 auto;}}',
    ].join('\n')

    let translate = (key) => key

    const numberText = (value) => {
      const number = Number(value)
      return Number.isFinite(number) ? String(Math.round(number)) : '—'
    }

    const reductionText = (before, after) => {
      if (!(before > 0)) return ''
      const percent = Math.max(0, Math.round((1 - after / before) * 100))
      return `${percent}`
    }

    /** Размер в человеческом виде: те же единицы, что в Markdown-отчётах host. */
    function sizeText(value) {
      const bytes = Number(value)
      if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б'
      const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']
      let size = bytes
      let unit = 0
      while (size >= 1024 && unit < units.length - 1) {
        size /= 1024
        unit += 1
      }
      const digits = unit === 0 || size >= 100 ? 0 : 1
      return `${String(size.toFixed(digits)).replace('.0', '').replace('.', ',')} ${units[unit]}`
    }

    /** Размер строки в UTF-8: кириллица занимает 2 байта, а не 1 символ. */
    function utf8ByteLength(value) {
      const text = String(value ?? '')
      try {
        if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
      } catch {
        // ниже — запасной подсчёт без TextEncoder
      }
      try {
        return encodeURIComponent(text).replace(/%[0-9A-F]{2}/gi, 'x').length
      } catch {
        return text.length
      }
    }

    /** Длительность: `2 ч 12 мин`, `45 мин`, `12 с`. */
    function durationText(value) {
      const ms = Math.max(0, Number(value) || 0)
      if (ms < 1000) return '—'
      const seconds = Math.round(ms / 1000)
      if (seconds < 60) return `${seconds} с`
      const minutes = Math.round(seconds / 60)
      if (minutes < 60) return `${minutes} мин`
      const hours = Math.floor(minutes / 60)
      const rest = minutes % 60
      return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`
    }

    /** Деньги: `$0,42`, для малых сумм — четыре знака. */
    function moneyText(value) {
      const number = Number(value) || 0
      const digits = number !== 0 && Math.abs(number) < 0.01 ? 4 : 2
      const text = number.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')
      return `$${text === '' ? '0' : text}`
    }

    /** Число с пробелами в разрядах: `2 343`. */
    function countText(value) {
      const number = Math.max(0, Math.round(Number(value) || 0))
      return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
    }

    /** Скачать Markdown средствами браузера: без записи на диск host-частью. */
    function downloadMarkdown(fileName, markdown) {
      try {
        if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') return false
        const blob = new Blob([String(markdown ?? '')], { type: 'text/markdown;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = typeof fileName === 'string' && fileName !== '' ? fileName : 'session.md'
        anchor.rel = 'noopener'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        return true
      } catch {
        return false
      }
    }

    async function post(path, payload) {
      const response = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
      })
      const text = await response.text().catch(() => '')
      if (!response.ok) {
        let detail = text
        try {
          const parsed = JSON.parse(text)
          if (parsed !== null && typeof parsed === 'object' && typeof parsed.message === 'string') detail = parsed.message
        } catch {
          // оставляем как есть
        }
        const error = new Error(`${response.status} ${path}${detail === '' ? '' : `: ${detail.slice(0, 200)}`}`)
        error.status = response.status
        throw error
      }
      try {
        return JSON.parse(text)
      } catch {
        const error = new Error(`ответ без JSON: ${text.slice(0, 200)}`)
        error.status = response.status
        throw error
      }
    }

    function describeError(error) {
      const message = String(error?.message ?? error)
      if (error?.status === 404) {
        return `${message}. Host-часть плагина не загрузилась — полностью закройте DSH (включая значок в трее) и запустите снова; обновления страницы недостаточно.`
      }
      if (error?.status === undefined) return message
      return translate('errorNetwork', { message })
    }

    function sessionLabel(session, t) {
      const title = typeof session.title === 'string' && session.title !== '' ? session.title : t('untitled')
      let date = ''
      if (Number.isFinite(Number(session.createdAt)) && Number(session.createdAt) > 0) {
        try {
          date = new Date(Number(session.createdAt)).toLocaleDateString()
        } catch {
          date = ''
        }
      }
      const parts = [title]
      if (date !== '') parts.push(date)
      return parts.join(' · ')
    }

    /** Шапка страницы: квадрат с иконкой, заголовок, статус-чип и «Обновить». */
    function PageHeader({ icon, title, subtitle, chipLabel, chipTone, refreshLabel, refreshTitle, onRefresh, open, onToggle }) {
      return h(
        'div',
        { className: 'dshcm-page-head', style: UI.head },
        h('div', { style: UI.icon }, icon),
        h(
          'div',
          { style: UI.headText },
          h('h1', { style: UI.title }, title),
          subtitle !== '' ? h('p', { className: 'dshcm-page-subtitle', style: UI.subtitle }, subtitle) : null,
        ),
        h(
          'div',
          { className: 'dshcm-page-head-right', style: UI.headRight },
          h(
            'span',
            { className: 'dshcm-page-chip', style: chipStyle(chipTone), 'data-dsh-compact-chip': 'status', role: 'status' },
            h('span', { style: CHIP_DOT }),
            chipLabel,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshcm-page-refresh',
              style: UI.refresh,
              title: refreshTitle,
              'aria-label': refreshTitle,
              onClick: onRefresh,
            },
            refreshLabel,
          ),
          onToggle === undefined ? null : h(ToggleIcon, { open, onClick: onToggle }),
        ),
      )
    }

    /** Карточка-секция: акцентная полоска, заголовок 14/600 и содержимое. */
    function SectionCard({ title, children }) {
      return h(
        'section',
        { style: UI.card },
        h('div', { style: UI.sectionHead }, h('span', { style: UI.bar }), h('h2', { style: UI.sectionTitle }, title)),
        children,
      )
    }

    /** Свёрнутый раздел второстепенного: кнопка-заголовок и скрытое тело. */
    function Accordion({ title, children }) {
      const [open, setOpen] = React.useState(false)
      return h(
        'section',
        { className: 'dshcm-page-acc' },
        h(
          'button',
          {
            type: 'button',
            className: 'dshcm-page-acc-toggle',
            style: { ...BTN.secondary, height: 32, padding: '0 12px', justifyContent: 'flex-start' },
            'aria-expanded': open === true ? 'true' : 'false',
            title,
            'aria-label': title,
            onClick: () => setOpen(!open),
          },
          h('span', { 'aria-hidden': true, style: { fontSize: 12, lineHeight: 1 } }, open === true ? '▾' : '▸'),
          h('span', null, title),
        ),
        h('div', { className: 'dshcm-page-acc-body', hidden: open !== true }, children),
      )
    }

    /** Плашка ошибки или сообщения: цвет из состояния темы. */
    function Alert({ tone, text }) {
      const palette = {
        error: 'var(--dsw-alias-state-error-primary)',
        warn: 'var(--dsw-alias-state-warn-primary)',
        success: 'var(--dsw-alias-state-success-primary)',
      }
      const color = palette[tone] ?? palette.error
      return h(
        'div',
        {
          role: tone === 'error' ? 'alert' : 'status',
          'aria-live': tone === 'error' ? 'assertive' : 'polite',
          style: {
            boxSizing: 'border-box',
            padding: '10px 12px',
            borderRadius: 12,
            fontSize: 12.5,
            lineHeight: 1.5,
            border: `1px solid color-mix(in srgb, ${color} 42%, var(--dsw-alias-border-l2))`,
            background: `color-mix(in srgb, ${color} 10%, var(--dsw-alias-bg-layer-1))`,
            color: 'var(--dsw-alias-label-primary)',
          },
        },
        text,
      )
    }

    /** Пустое состояние: иконка 32, текст tertiary и подсказка. */
    function EmptyState({ icon, text, hint }) {
      return h(
        'div',
        { style: UI.empty },
        h('span', { style: UI.emptyIcon }, icon),
        h('span', { style: UI.emptyText }, text),
        hint === '' ? null : h('span', { style: UI.paragraph }, hint),
      )
    }

    /** Кнопка-шеврон: свернуть страницу до шапки или развернуть обратно. */
    function ToggleIcon({ open, onClick }) {
      return h(
        'button',
        {
          type: 'button',
          onClick,
          title: open ? translate('collapse') : translate('open'),
          'aria-label': open ? translate('collapse') : translate('open'),
          'aria-expanded': open ? 'true' : 'false',
          className: 'dshcm-page-icon',
          style: UI.iconButton,
        },
        h(
          'svg',
          {
            width: 16,
            height: 16,
            viewBox: '0 0 24 24',
            fill: 'none',
            'aria-hidden': 'true',
            focusable: 'false',
            style: { transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s ease' },
          },
          h('path', {
            d: 'M6 15l6-6 6 6',
            stroke: 'currentColor',
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        ),
      )
    }


    /**
     * Страница настроек: на странице плагина рисует себя целиком (шапка, карточки),
     * а в панели левого меню — только содержимое (`bare`), потому что шапку и
     * отступы даёт `CompactPanelPage`.
     */
    function CompactCard(props) {
      const bare = props?.bare === true
      const t = (key, params) => translate(key, params)
      const [open, setOpen] = React.useState(true)
      const [state, setState] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [selectedId, setSelectedId] = React.useState('')
      const [budget, setBudget] = React.useState(String(DEFAULT_BUDGET))
      // Позиция хука сохранена для совместимости с существующими рендер-тестами:
      // сохранение теперь всегда автоматическое, чекбокса в интерфейсе нет.
      const [saveFile, setSaveFile] = React.useState(true)
      const [result, setResult] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      // Новые страницы: состояния добавляются в конец, чтобы порядок хуков
      // старых тестов и панели не менялся.
      const [tab, setTab] = React.useState('compress')
      const [digestPeriod, setDigestPeriod] = React.useState('today')
      const [digestResult, setDigestResult] = React.useState(null)
      const [digestBusy, setDigestBusy] = React.useState(false)
      const [exportResult, setExportResult] = React.useState(null)
      const [exportBusy, setExportBusy] = React.useState(false)
      const [diskReport, setDiskReport] = React.useState(null)
      const [diskBusy, setDiskBusy] = React.useState(false)

      React.useEffect(() => {
        if (!open || state !== null) return undefined
        let cancelled = false
        setLoading(true)
        setError('')
        post(STATE_PATH, {})
          .then((payload) => {
            if (cancelled) return
            if (payload === null || payload.ok !== true) {
              throw new Error(typeof payload?.message === 'string' ? payload.message : t('errorState'))
            }
            const sessions = Array.isArray(payload.sessions) ? payload.sessions : []
            setState(payload)
            setSelectedId(sessions[0]?.id ?? '')
            const defaults = payload.settings?.budget
            setBudget(String(Number.isFinite(Number(defaults)) ? Number(defaults) : DEFAULT_BUDGET))
          })
          .catch((caught) => {
            if (!cancelled) setError(describeError(caught))
          })
          .finally(() => {
            if (!cancelled) setLoading(false)
          })
        return () => {
          cancelled = true
        }
      }, [open, state])

      const sessions = Array.isArray(state?.sessions) ? state.sessions : []
      const minBudget = Number(state?.settings?.minBudget) || 300
      const maxBudget = Number(state?.settings?.maxBudget) || 200000
      const selected = sessions.find((session) => session.id === selectedId)
      const journalPath = typeof selected?.path === 'string' ? selected.path : ''

      const compress = async () => {
        if (busy) return
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const payload = await post(PREVIEW_PATH, {
            sessionId: selectedId,
            budget: Number(budget) || DEFAULT_BUDGET,
            save: true,
          })
          if (payload === null || payload.ok !== true) {
            throw new Error(typeof payload?.message === 'string' ? payload.message : t('errorPreview'))
          }
          setResult(payload)
          const savedFiles = Array.isArray(payload.files) ? payload.files : []
          if (savedFiles.length > 0) {
            setNotice(t('savedFiles', { files: savedFiles.map((file) => file.name).join(' · ') }))
          } else if (typeof payload.savedPath === 'string' && payload.savedPath !== '') {
            setNotice(t('savedTo', { path: payload.savedPath }))
          }
        } catch (caught) {
          setResult(null)
          setError(describeError(caught))
        } finally {
          setBusy(false)
        }
      }

      const copy = async () => {
        if (result === null) return
        try {
          await navigator.clipboard.writeText(result.markdown)
          setError('')
          setNotice(t('copied'))
        } catch {
          setNotice('')
          setError(t('copyFailed'))
        }
      }

      /** Копирование для новых страниц: текст и ключ успешной подписи. */
      const copyText = async (text, successKey) => {
        try {
          await navigator.clipboard.writeText(String(text ?? ''))
          setError('')
          setNotice(t(successKey))
        } catch {
          setNotice('')
          setError(t('copyFailed'))
        }
      }

      /** «Собрать дайджест»: период уходит на host, ответ — тот же Markdown. */
      const buildDigest = async () => {
        if (digestBusy) return
        setDigestBusy(true)
        setError('')
        setNotice('')
        try {
          const payload = await post(DIGEST_PATH, { period: digestPeriod })
          if (payload === null || payload.ok !== true) {
            throw new Error(typeof payload?.message === 'string' ? payload.message : t('digestError'))
          }
          setDigestResult(payload)
        } catch (caught) {
          setDigestResult(null)
          setError(describeError(caught))
        } finally {
          setDigestBusy(false)
        }
      }

      /** «Собрать Markdown»: полный экспорт выбранной сессии. */
      const buildExport = async () => {
        if (exportBusy) return
        setExportBusy(true)
        setError('')
        setNotice('')
        try {
          const payload = await post(EXPORT_PATH, { sessionId: selectedId })
          if (payload === null || payload.ok !== true) {
            throw new Error(typeof payload?.message === 'string' ? payload.message : t('exportError'))
          }
          setExportResult(payload)
        } catch (caught) {
          setExportResult(null)
          setError(describeError(caught))
        } finally {
          setExportBusy(false)
        }
      }

      /** «Скачать .md»: файл собирает браузер, host на диск не пишет. */
      const downloadExport = () => {
        if (exportResult === null) return
        const saved = downloadMarkdown(exportResult.fileName, exportResult.markdown)
        if (saved) {
          setError('')
          setNotice(t('exportDownloaded'))
        } else {
          setNotice('')
          setError(t('exportDownloadFailed'))
        }
      }

      /** «Обновить отчёт»: read-only сканирование областей на host. */
      const loadDisk = async () => {
        if (diskBusy) return
        setDiskBusy(true)
        setError('')
        setNotice('')
        try {
          const payload = await post(DISK_PATH, {})
          if (payload === null || payload.ok !== true) {
            throw new Error(typeof payload?.message === 'string' ? payload.message : t('diskError'))
          }
          setDiskReport(payload)
        } catch (caught) {
          setDiskReport(null)
          setError(describeError(caught))
        } finally {
          setDiskBusy(false)
        }
      }

      /** Смена вкладки: прошлые ошибки и подсказки не переезжают на новую. */
      const selectTab = (next) => {
        if (next === tab) return
        setTab(next)
        setError('')
        setNotice('')
      }

      // Отчёт по диску считается при первом открытии вкладки: это сотни тысяч
      // файлов, поэтому без явного нажатия его не трогаем.
      React.useEffect(() => {
        if (!open || tab !== 'disk' || diskReport !== null || diskBusy) return undefined
        void loadDisk()
        return undefined
      }, [open, tab, diskReport, diskBusy])

      const toggleOpen = () => {
        if (open) {
          setOpen(false)
          // при следующем открытии список сессий перечитается
          setState(null)
        } else {
          setOpen(true)
        }
      }

      /** «Обновить» в шапке: перечитать список сессий и сбросить все результаты. */
      const refresh = () => {
        setState(null)
        setResult(null)
        setDigestResult(null)
        setExportResult(null)
        setDiskReport(null)
        setError('')
        setNotice('')
      }

      /** Выбор сессии: общий для «Сжатия» и «Экспорта», чистит оба результата. */
      const chooseSession = (id) => {
        setSelectedId(id)
        setResult(null)
        setExportResult(null)
        setNotice('')
        setError('')
      }

      const sessionOptions = sessions.map((session) => h(
        'option',
        { key: session.id, value: session.id },
        `${sessionLabel(session, t)}${session.root === false ? ' (subagent)' : ''}`,
      ))

      const sessionSelect = h(
        'select',
        {
          className: 'dshcm-page-field',
          style: UI.select,
          value: selectedId,
          title: t('sessionTitle'),
          'aria-label': t('sessionLabel'),
          onChange: (event) => chooseSession(event.target.value),
        },
        ...sessionOptions,
      )

      const counters = result === null
        ? null
        : h(
            'div',
            { style: UI.counters },
            h('span', null, t('counters', { before: numberText(result.before), after: numberText(result.after) })),
            h(
              'span',
              { className: 'dshcm-page-badge', style: chipStyle('ok'), 'data-dsh-compact-chip': 'reduction' },
              `−${reductionText(Number(result.before), Number(result.after))}%`,
            ),
          )

      /** Метрика дайджеста: подпись и значение в одном чипе. */
      const metricChip = (key, label, value, tone) => h(
        'span',
        { key, className: 'dshcm-page-badge', style: chipStyle(tone), 'data-dsh-compact-chip': key },
        h('span', { style: CHIP_DOT }),
        h('span', null, `${label}: `),
        h('span', { style: UI.metricValue }, value),
      )

      // Активная вкладка задаёт статус в шапке и занятость кнопок.
      const activeBusy = tab === 'digest'
        ? digestBusy
        : tab === 'export'
          ? exportBusy
          : tab === 'disk'
            ? diskBusy
            : busy
      const activeDone = tab === 'digest'
        ? digestResult !== null
        : tab === 'export'
          ? exportResult !== null
          : tab === 'disk'
            ? diskReport !== null
            : result !== null

      // Статус в шапке: ошибка, загрузка, готовый результат или ожидание.
      const chipTone = error !== ''
        ? 'error'
        : loading || activeBusy
          ? 'warn'
          : activeDone
            ? 'ok'
            : 'muted'
      const readyLabel = tab === 'digest'
        ? t('statusReadyDigest')
        : tab === 'export'
          ? t('statusReadyExport')
          : tab === 'disk'
            ? t('statusReadyDisk')
            : t('statusReady')
      const chipLabel = error !== ''
        ? t('statusError')
        : loading || activeBusy
          ? (loading ? t('loading') : t('statusBusy'))
          : activeDone
            ? readyLabel
            : t('statusIdle')

      /**
       * Шапка страницы: на странице плагина — заголовок плагина, в панели
       * левого меню — короткое название и подзаголовок. Статус-чип и «Обновить»
       * (32 px) есть в обоих режимах: это те же данные, что видны пользователю.
       */
      const pageHead = props?.head === false
        ? null
        : h(PageHeader, {
            key: 'page-head',
            icon: '🗜️',
            title: bare ? t('title') : t('heading'),
            subtitle: bare
              ? t('panelSubtitle')
              : tab === 'digest'
                ? t('hintDigest')
                : tab === 'export'
                  ? t('hintExport')
                  : tab === 'disk'
                    ? t('hintDisk')
                    : t('hint'),
            chipLabel,
            chipTone,
            refreshLabel: t('refresh'),
            refreshTitle: t('refreshTitle'),
            onRefresh: refresh,
            open,
            onToggle: bare ? undefined : toggleOpen,
          })

      /** Вкладки-страницы плагина: «Сжатие», «Дайджест», «Экспорт», «Диск».
       *  «Экспорт» — второстепенная страница: на «Сжатии» она открывается из
       *  «Дополнительно», а на самой странице экспорта вкладка снова видна. */
      const visibleTabs = tab === 'export' ? TABS : TABS.filter((entry) => entry.key !== 'export')
      const tabBar = h(
        'div',
        { className: 'dshcm-page-tabs', style: UI.tabs, role: 'tablist', 'aria-label': t('tabsLabel') },
        ...visibleTabs.map((entry) => h(
          'button',
          {
            key: entry.key,
            type: 'button',
            role: 'tab',
            'aria-selected': tab === entry.key ? 'true' : 'false',
            title: t(entry.titleKey),
            className: tab === entry.key ? 'dshcm-page-tab dshcm-page-tab-active' : 'dshcm-page-tab',
            style: tab === entry.key ? UI.tabActive : UI.tab,
            'data-dsh-compact-tab': entry.key,
            onClick: () => selectTab(entry.key),
          },
          h('span', { 'aria-hidden': true, style: { fontSize: 14, lineHeight: 1 } }, entry.icon),
          t(entry.labelKey),
        )),
      )

      /** Карточки страницы «Сжатие»: сессия, предпросмотр выжимки и «Дополнительно». */
      const compressCards = [
        h(
          SectionCard,
          { key: 'params', title: t('settingsLabel') },
          loading ? h('span', { style: UI.hint }, t('loading')) : null,
          state !== null && state.zstd === false ? h(Alert, { tone: 'warn', text: t('noZstd') }) : null,
          h(
            'div',
            { className: 'dshcm-page-grid', style: UI.grid },
            h(
              'div',
              { style: UI.field },
              h('span', { style: UI.label }, t('sessionLabel')),
              !loading && sessions.length === 0
                ? h(EmptyState, { icon: '📭', text: t('sessionsEmpty'), hint: t('sessionsEmptyHint') })
                : sessionSelect,
            ),
          ),
        ),
        h(
          SectionCard,
          { key: 'result', title: t('resultLabel') },
          h(
            'div',
            { className: 'dshcm-page-actions' },
            h(
              'button',
              {
                className: 'dshcm-page-primary',
                style: UI.primary,
                onClick: () => void compress(),
                disabled: busy || sessions.length === 0,
                title: t('compressTitle'),
              },
              busy ? t('compressing') : t('compress'),
            ),
            result === null
              ? null
              : h(
                  'button',
                  { className: 'dshcm-page-button', style: UI.secondary, onClick: () => void copy(), title: t('copyTitle') },
                  t('copy'),
                ),
          ),
          counters,
          h('pre', { style: UI.pre }, result === null ? t('resultEmpty') : String(result.markdown ?? '')),
        ),
      ]

      /** «Дополнительно» на «Сжатии»: формат выжимки и служебные детали. */
      const compressAdvanced = h(
        Accordion,
        { title: t('advancedTitle') },
        h('p', { style: UI.paragraph }, t('advancedHint')),
        h(
          'div',
          { style: UI.field },
          h('span', { style: UI.label }, t('budgetLabel')),
          h('input', {
            className: 'dshcm-page-field',
            style: UI.input,
            type: 'number',
            min: minBudget,
            max: maxBudget,
            step: 500,
            value: budget,
            title: t('budgetTitle'),
            'aria-label': t('budgetLabel'),
            onChange: (event) => setBudget(event.target.value),
          }),
          h('span', { style: UI.paragraph }, t('budgetHint', { min: numberText(minBudget), max: numberText(maxBudget) })),
        ),
        h('p', { style: UI.paragraph, 'data-dsh-compact-autosave': 'true' }, t('autoSaveHint')),
        journalPath === '' ? null : h('span', { style: UI.hint }, t('journal', { path: journalPath })),
        h('p', { style: UI.paragraph }, t('hintExport')),
        h(
          'div',
          { className: 'dshcm-page-actions' },
          h(
            'button',
            {
              type: 'button',
              role: 'tab',
              'aria-selected': 'false',
              className: 'dshcm-page-tab',
              style: UI.tab,
              'data-dsh-compact-tab': 'export',
              title: t('tabExportTitle'),
              onClick: () => selectTab('export'),
            },
            h('span', { 'aria-hidden': true, style: { fontSize: 14, lineHeight: 1 } }, '📄'),
            t('tabExport'),
          ),
        ),
      )

      /** Карточки страницы «Дайджест»: период и готовый Markdown. */
      const digestTotals = digestResult !== null && typeof digestResult.totals === 'object' ? digestResult.totals : null
      // Источник трат необязателен: host отдаёт `expenses.available:false`, когда
      // dsh-expenses не установлен. Старый ответ без поля считаем доступным.
      // До сборки дайджеста статус берём из `/state`, после — из ответа `/digest`.
      const digestExpenses = digestResult !== null && typeof digestResult.expenses === 'object' && digestResult.expenses !== null
        ? digestResult.expenses
        : null
      const stateExpenses = state !== null && typeof state === 'object' && typeof state.expenses === 'object' && state.expenses !== null
        ? state.expenses
        : null
      const spendStatus = digestExpenses ?? stateExpenses
      const spendAvailable = spendStatus === null || spendStatus.available !== false
      const digestSourceKeys = [
        'digestSourceSessions',
        'digestSourceSummary',
        spendAvailable ? 'digestSourceSpend' : 'digestSpendUnavailable',
        'digestSourceSubagents',
      ]
      const digestMetrics = digestTotals === null
        ? null
        : h(
            'div',
            { style: UI.counters },
            metricChip('digest-sessions', t('digestSessions'), countText(digestTotals.sessions), 'brand'),
            metricChip('digest-subagents', t('digestSubagents'), countText(digestTotals.subagents), 'muted'),
            metricChip('digest-duration', t('digestDuration'), durationText(digestTotals.durationMs), 'muted'),
            metricChip(
              'digest-spend',
              t('digestSpend'),
              spendAvailable ? moneyText(digestTotals.costUsd) : '—',
              spendAvailable ? 'ok' : 'muted',
            ),
          )

      const digestCards = [
        h(
          SectionCard,
          { key: 'digest-params', title: t('periodLabel') },
          h(
            'div',
            { className: 'dshcm-page-actions' },
            ...PERIODS.map((period) => h(
              'button',
              {
                key: period.key,
                type: 'button',
                className: digestPeriod === period.key ? 'dshcm-page-primary' : 'dshcm-page-button',
                style: digestPeriod === period.key
                  ? { ...UI.primary, height: 32, padding: '0 12px' }
                  : { ...UI.secondary, height: 32, padding: '0 12px' },
                'aria-pressed': digestPeriod === period.key ? 'true' : 'false',
                'data-dsh-compact-period': period.key,
                title: t(period.titleKey),
                onClick: () => {
                  setDigestPeriod(period.key)
                  setDigestResult(null)
                  setError('')
                  setNotice('')
                },
              },
              t(period.labelKey),
            )),
            h(
              'button',
              {
                className: 'dshcm-page-primary',
                style: UI.primary,
                onClick: () => void buildDigest(),
                disabled: digestBusy,
                title: t('digestBuildTitle'),
              },
              digestBusy ? t('digestBuilding') : t('digestBuild'),
            ),
          ),
          h('span', { style: UI.paragraph }, t(spendAvailable ? 'digestSource' : 'digestSourceUnavailable')),
          h(
            'ul',
            { style: UI.list, 'data-dsh-digest-sources': 'list' },
            ...digestSourceKeys.map((key) => h(
              'li',
              { key, style: UI.listItem },
              t(key),
            )),
          ),
        ),
        h(
          SectionCard,
          { key: 'digest-result', title: t('digestLabel') },
          h(
            'div',
            { className: 'dshcm-page-actions' },
            digestResult === null
              ? null
              : h(
                  'button',
                  {
                    className: 'dshcm-page-button',
                    style: UI.secondary,
                    onClick: () => void copyText(digestResult.markdown, 'digestCopied'),
                    title: t('digestCopyTitle'),
                  },
                  t('copy'),
                ),
          ),
          digestMetrics,
          h('pre', { style: UI.pre }, digestResult === null ? t('digestEmpty') : String(digestResult.markdown ?? '')),
        ),
      ]

      /** Карточки страницы «Экспорт»: сессия и полный Markdown. */
      const exportCards = [
        h(
          SectionCard,
          { key: 'export-params', title: t('exportLabel') },
          h(
            'div',
            { style: UI.field },
            h('span', { style: UI.label }, t('sessionLabel')),
            sessions.length === 0 ? h(EmptyState, { icon: '📭', text: t('sessionsEmpty'), hint: t('sessionsEmptyHint') }) : sessionSelect,
            journalPath === '' ? null : h('span', { style: UI.hint }, t('journal', { path: journalPath })),
          ),
          h(
            'div',
            { className: 'dshcm-page-actions' },
            h(
              'button',
              {
                className: 'dshcm-page-primary',
                style: UI.primary,
                onClick: () => void buildExport(),
                disabled: exportBusy || sessions.length === 0,
                title: t('exportBuildTitle'),
              },
              exportBusy ? t('exportBuilding') : t('exportBuild'),
            ),
          ),
          h('span', { style: UI.paragraph }, t('exportHint')),
        ),
        h(
          SectionCard,
          { key: 'export-result', title: t('exportResultLabel') },
          h(
            'div',
            { className: 'dshcm-page-actions' },
            exportResult === null
              ? null
              : h(
                  'button',
                  {
                    className: 'dshcm-page-button',
                    style: UI.secondary,
                    onClick: () => downloadExport(),
                    title: t('exportDownloadTitle'),
                  },
                  t('exportDownload'),
                ),
            exportResult === null
              ? null
              : h(
                  'button',
                  {
                    className: 'dshcm-page-button',
                    style: UI.secondary,
                    onClick: () => void copyText(exportResult.markdown, 'exportCopied'),
                    title: t('exportCopyTitle'),
                  },
                  t('copy'),
                ),
          ),
          exportResult === null
            ? null
            : h(
                'span',
                { style: UI.hint, 'data-dsh-compact-export-size': 'size' },
                t('exportSize', {
                  chars: countText(exportResult.chars),
                  bytes: sizeText(
                    Number.isFinite(Number(exportResult.bytes)) && exportResult.bytes !== null && exportResult.bytes !== undefined
                      ? Math.max(0, Number(exportResult.bytes))
                      : utf8ByteLength(exportResult.markdown),
                  ),
                }),
              ),
          exportResult !== null && exportResult.truncated === true
            ? h(Alert, {
                tone: 'warn',
                text: t('exportTruncated', {
                  shown: countText((exportResult.stats?.messages ?? 0) - (exportResult.stats?.dropped ?? 0)),
                  total: countText(exportResult.stats?.messages ?? 0),
                }),
              })
            : null,
          h('pre', { style: UI.pre }, exportResult === null ? t('exportEmpty') : String(exportResult.markdown ?? '')),
        ),
      ]

      /** Строка области в отчёте по диску: имя, объём, полоса доли. */
      const areaRow = (area) => h(
        'div',
        { key: area.key, style: UI.areaRow, 'data-dsh-disk-area': area.key },
        h(
          'div',
          { style: UI.areaHead },
          h('span', { style: UI.areaName }, String(area.label ?? area.key)),
          h('span', { style: UI.areaBytes }, String(area.bytesText ?? '—')),
        ),
        area.displayPath === undefined || area.displayPath === '' ? null : h('span', { style: UI.hint }, String(area.displayPath)),
        h(
          'div',
          { style: UI.barTrack },
          h('div', { style: { ...UI.barFill, width: `${Math.max(0, Math.min(100, Math.round((Number(area.share) || 0) * 100)))}%` } }),
        ),
        h(
          'span',
          { style: UI.hint },
          `${t('diskFiles', { count: String(area.filesText ?? '0') })}${area.exists === true ? '' : ` · ${t('diskMissing')}`}`,
        ),
      )

      const diskAreaCards = diskReport === null
        ? [
            h(
              SectionCard,
              { key: 'disk-areas', title: t('diskAreas') },
              h(
                'div',
                { className: 'dshcm-page-actions' },
                h(
                  'button',
                  {
                    className: 'dshcm-page-primary',
                    style: UI.primary,
                    onClick: () => void loadDisk(),
                    disabled: diskBusy,
                    title: t('diskBuild'),
                  },
                  diskBusy ? t('diskBuilding') : t('diskBuild'),
                ),
                h('span', { className: 'dshcm-page-badge', style: chipStyle('muted'), 'data-dsh-compact-chip': 'disk-readonly' }, t('diskReadonly')),
              ),
              h(EmptyState, { icon: '💽', text: t('diskEmpty'), hint: t('diskHint') }),
            ),
          ]
        : [
            h(
              SectionCard,
              { key: 'disk-areas', title: t('diskAreas') },
              h(
                'div',
                { className: 'dshcm-page-actions' },
                h(
                  'button',
                  {
                    className: 'dshcm-page-primary',
                    style: UI.primary,
                    onClick: () => void loadDisk(),
                    disabled: diskBusy,
                    title: t('diskBuild'),
                  },
                  diskBusy ? t('diskBuilding') : t('diskBuild'),
                ),
                h('span', { className: 'dshcm-page-badge', style: chipStyle('muted'), 'data-dsh-compact-chip': 'disk-readonly' }, t('diskReadonly')),
              ),
              h(
                'div',
                { style: UI.counters },
                metricChip('disk-total', t('diskTotal'), String(diskReport.totals?.bytesText ?? '—'), 'brand'),
                metricChip('disk-files', t('diskFilesTotal'), String(diskReport.totals?.filesText ?? '—'), 'muted'),
              ),
              h('div', { style: UI.areaList }, ...(Array.isArray(diskReport.areas) ? diskReport.areas : []).map(areaRow)),
              h('span', { style: UI.hint }, t('diskGenerated', { time: String(diskReport.generatedText ?? '') })),
            ),
            h(
              SectionCard,
              { key: 'disk-top', title: t('diskTop') },
              (Array.isArray(diskReport.top) ? diskReport.top : []).length === 0
                ? h('span', { style: UI.paragraph }, t('diskTopEmpty'))
                : h(
                    'ol',
                    { style: UI.list, 'data-dsh-disk-top': 'list' },
                    ...(Array.isArray(diskReport.top) ? diskReport.top : []).map((item, index) => h(
                      'li',
                      { key: `top-${index}`, style: UI.listItem },
                      `${String(item.displayPath ?? item.path ?? '')} — ${String(item.bytesText ?? '')}`,
                    )),
                  ),
            ),
            h(
              SectionCard,
              { key: 'disk-recommendations', title: t('diskRecommendations') },
              h(
                'ul',
                { style: UI.list, 'data-dsh-disk-recommendations': 'list' },
                ...(Array.isArray(diskReport.recommendations) ? diskReport.recommendations : []).map((item, index) => h(
                  'li',
                  {
                    key: `rec-${index}`,
                    style: UI.listItem,
                    'data-dsh-disk-tone': typeof item?.tone === 'string' ? item.tone : 'info',
                  },
                  String(item?.text ?? ''),
                )),
              ),
            ),
          ]

      const activeRows = tab === 'digest'
        ? digestCards
        : tab === 'export'
          ? exportCards
          : tab === 'disk'
            ? [
                h('div', { key: 'disk-grid', className: 'dshcm-page-cards', style: UI.cardsGrid }, diskAreaCards[0], diskAreaCards[1]),
                diskAreaCards[2],
              ]
            : [
                h('div', { key: 'compress-grid', className: 'dshcm-page-cards', style: UI.cardsGrid }, ...compressCards),
                compressAdvanced,
              ]

      const blocks = bare ? [] : [h('style', { key: 'page-css' }, PAGE_CSS)]
      if (pageHead !== null) blocks.push(pageHead)
      blocks.push(
        error === '' ? null : h(Alert, { key: 'error', tone: 'error', text: error }),
        notice === '' ? null : h(Alert, { key: 'notice', tone: 'success', text: notice }),
      )

      if (open) {
        blocks.push(tabBar, ...activeRows)
      }

      return h(
        'div',
        bare
          ? { className: 'dshcm-page-body', style: UI.body }
          : { className: 'dshcm-page', style: UI.page },
        blocks,
      )
    }

    /**
     * Главная панель плагина: та же страница настроек в центрированной колонке
     * (maxWidth 960), но без страницы плагин-менеджера — только шапка плагина и
     * его элементы управления.
     */
    function CompactPanelPage() {
      return h(
        'section',
        { className: 'dshcm-page', style: UI.page, 'aria-label': translate('title'), 'data-dsh-panel': PANEL_ID },
        h('style', { key: 'page-css' }, PAGE_CSS),
        h(CompactCard, { key: 'settings', bare: true }),
      )
    }

    /** Иконка строки левой панели: эмодзи в размер, который просит хост. */
    function PanelIcon(props) {
      const requested = Number(props?.size)
      const size = Number.isFinite(requested) && requested > 0 ? requested : 16
      return h(
        'span',
        {
          'data-dsh-panel-icon': PANEL_STATE_ID,
          'aria-hidden': true,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: size,
            height: size,
            fontSize: Math.round(size * 0.95),
            lineHeight: 1,
          },
        },
        PANEL_EMOJI,
      )
    }

    /** Закреплена ли панель: состояние ведёт «Оформление интерфейса» (dsh-polish). */
    function isPanelPinned() {
      try {
        if (typeof localStorage === 'undefined' || localStorage === null) return true
        const raw = localStorage.getItem(PANEL_STATE_KEY)
        // Пока оформление не сохраняло состояние, все панели видны и закреплены.
        if (raw === null || raw === '') return true
        const state = JSON.parse(raw)
        if (!Array.isArray(state?.pinned)) return true
        return state.pinned.includes(PANEL_STATE_ID) || state.pinned.includes(PANEL_ID)
      } catch {
        return true
      }
    }

    /**
     * Панель в левой панели: `main` регистрируется всегда (она есть и в меню
     * «Ещё»), строка `sidebar.panellist` — только когда панель закреплена.
     * Событие `dsh-polish:panels-changed` приходит из «Оформления интерфейса»
     * после закрепления/открепления: перечитываем состояние и перерегистрируем
     * строку, сняв прошлую регистрацию.
     */
    function registerPanels(ctx) {
      try {
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, CompactPanelPage),
        )
      } catch (error) {
        console.error('[dsh-compact] панель в левом меню недоступна:', error)
      }

      let disposeSidebar = null
      const syncSidebar = () => {
        if (typeof disposeSidebar === 'function') {
          try {
            disposeSidebar()
          } catch (error) {
            console.error('[dsh-compact] не удалось снять строку левой панели:', error)
          }
          disposeSidebar = null
        }
        if (!isPanelPinned()) return
        try {
          let dispose = null
          const outer = ctx.slots.inject('sidebar.panellist', () => {
            dispose = ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: PANEL_ORDER,
                label: () => translate('title'),
                locale: NS,
              },
              PanelIcon,
            )
            return dispose
          })
          disposeSidebar = typeof dispose === 'function' ? dispose : outer
        } catch (error) {
          disposeSidebar = null
          console.error('[dsh-compact] строка в левой панели недоступна:', error)
        }
      }
      syncSidebar()

      try {
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener(PANELS_CHANGED_EVENT, syncSidebar)
        }
      } catch (error) {
        console.error('[dsh-compact] событие панелей недоступно:', error)
      }
    }

    /** Содержимое карточки на странице своего плагина. */
    function DetailCard_dshcompact(props) {
      const subject = props?.subject
      const packageName =
        subject?.kind === 'bundle' && typeof subject?.pkg?.name === 'string'
          ? subject.pkg.name
          : typeof subject?.id === 'string'
            ? subject.id
            : ''
      if (packageName !== 'dsh-compact') return null
      return h(CompactCard)
    }

    function apply(ctx) {
      ctx.locale.register(NS, { en, ru })
      translate = ctx.locale.bind(NS)

      // Панель в левом меню: main — всегда, строка sidebar — только если закреплена.
      registerPanels(ctx)

      try {
        ctx.slots.inject('plugins.detail.section', () =>
          ctx.slots.register(
            {
              name: 'plugins.detail.section',
              id: 'dsh-compact-detail',
              order: 45,
              locale: NS,
            },
            DetailCard_dshcompact,
          ),
        )
      } catch (error) {
        console.error('[dsh-compact] секция страницы недоступна:', error)
      }
    }

    exports.apply = apply
    exports.inject = ['slots', 'locale']
    exports.NS = NS
    return module.exports
  },
})
