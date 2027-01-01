(() => {
  'use strict';

  const script = document.currentScript;
  const sheets = ['astragrid.css', 'themes/' + script.dataset.theme + '.css']
    .map(path => new URL(path, script.src).href);
  const instances = new Map();
  const ownedHosts = new WeakSet();
  const detachedHosts = new WeakSet();
  const messages = {
    fr: {
      search: 'Rechercher par colonne', closeSearch: 'Fermer et effacer les recherches',
      prefix: 'Commence par', clear: 'Effacer les recherches',
      resize: 'Largeur de la colonne', reset: 'Rétablir les largeurs',
      refresh: 'Actualiser', first: 'Première page', previous: 'Page précédente',
      export: 'Exporter', exportFailed: 'Impossible de créer le fichier.',
      pdfText: 'Certains caractères ne peuvent pas être affichés dans le PDF.',
      next: 'Page suivante', last: 'Dernière page', pages: 'Choisir une page',
      of: 'sur', empty: 'Aucun résultat', retry: 'Réessayer',
      failure: 'Impossible de charger les données.', denied: 'Accès refusé.',
      unconfirmed: 'Enregistrement non confirmé. Vérifiez les données avant de réessayer.',
      gone: 'Rechargez la page pour rouvrir cette grille.',
      expired: 'Session expirée. Veuillez vous reconnecter.',
      duplicate: 'Ce nom de grille est déjà utilisé.', styles: 'Impossible de charger la grille.',
      moduleReload: 'Impossible de charger un composant. Rechargez la page pour réessayer.',
      workerRetry: 'Impossible de préparer le fichier. Réessayez l’export.',
    },
    en: {
      search: 'Search columns', closeSearch: 'Close and clear searches',
      prefix: 'Starts with', clear: 'Clear searches',
      resize: 'Column width', reset: 'Reset column widths',
      refresh: 'Refresh', first: 'First page', previous: 'Previous page',
      export: 'Export', exportFailed: 'Unable to create the file.',
      pdfText: 'Some characters cannot be displayed in the PDF.',
      next: 'Next page', last: 'Last page', pages: 'Choose a page',
      of: 'of', empty: 'No results', retry: 'Retry',
      failure: 'Unable to load data.', denied: 'Access denied.',
      unconfirmed: 'Save not confirmed. Check the data before trying again.',
      gone: 'Reload the page to reopen this grid.',
      expired: 'Session expired. Please sign in again.',
      duplicate: 'This grid name is already in use.', styles: 'Unable to load the grid.',
      moduleReload: 'Unable to load a component. Reload the page to try again.',
      workerRetry: 'Unable to prepare the file. Try Export again.',
    },
  };
  const paths = {
    add: 'M12 4v16M4 12h16',
    edit: 'M3 21l1-5L16.4 3.6a2.8 2.8 0 0 1 4 4L8 20zM14.5 5.5l4 4',
    save: 'M4 12l5 5L20 6',
    cancel: 'M6 6l12 12M18 6L6 18',
    search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M16 16l5.5 5.5',
    clear: 'M3 5h18L14 13v6l-4 2v-8zM18 15l5 5m-5 0 5-5',
    reset: 'M3 5v14m18-14v14M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
    export: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
    refresh: 'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 14.4-3L21 10M3 14l2.6 4A8.5 8.5 0 0 0 20 15',
    first: 'M12 6l-6 6 6 6m7-12-6 6 6 6', last: 'M5 6l6 6-6 6m7-12 6 6-6 6',
    previous: 'M15 6l-6 6 6 6', next: 'M9 6l6 6-6 6', pages: 'M6 9l6 6 6-6',
  };
  const sizes = {
    fontSize: 'font-size', headerFontSize: 'header-font-size', rowHeight: 'row-height',
    headerHeight: 'header-height', toolbarHeight: 'toolbar-height', searchHeight: 'search-height',
    iconSize: 'icon-size', padding: 'padding', lineHeight: 'line-height',
  };

  function element(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text;
    return node;
  }

  function button(name, label, action) {
    const control = element('button', name);
    control.type = 'button';
    control.title = label;
    control.setAttribute('aria-label', label);
    control.onclick = action;
    if (paths[name]) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', paths[name]);
      svg.append(path);
      control.append(svg);
    } else {
      control.textContent = label;
    }
    return control;
  }

  function firstPage(host) {
    const node = host.querySelector('script[type="application/json"]');
    if (!node) throw new Error('Missing initial grid data.');
    node.remove();
    return JSON.parse(node.textContent);
  }

  function validPage(data) {
    if (!data || !Array.isArray(data.rows) || !Array.isArray(data.columns)
      || !Array.isArray(data.formats) || !data.layout || typeof data.layout !== 'object'
      || !Number.isSafeInteger(data.page) || data.page < 1
      || !Number.isSafeInteger(data.pageSize) || data.pageSize < 0
      || !(data.total === null || Number.isSafeInteger(data.total) && data.total >= 0)) return false;
    if (data.pageSize === 0) return data.page === 1 && data.total === data.rows.length;
    if (data.rows.length > data.pageSize) return false;
    const start = (data.page - 1) * data.pageSize;
    return Number.isSafeInteger(start) && (data.total === null || start + data.rows.length <= data.total);
  }

  function loadStyle(root, href) {
    return new Promise((resolve, reject) => {
      const link = element('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = resolve;
      link.onerror = reject;
      root.append(link);
    });
  }

  function callback(name) {
    if (!Object.hasOwn(window, name) || typeof window[name] !== 'function') {
      throw new Error('Missing AstraGrid callback: ' + name);
    }
    return window[name];
  }

  function cellValue(column, row, grid) {
    const value = column.dynamic ? null : row[column.field];
    if (column.formatter) return callback(column.formatter)(value, row, grid);
    if (value != null && column.labels && Object.hasOwn(column.labels, value)) return column.labels[value];
    return value;
  }

  function fitColumns(widths, minimum, available) {
    const total = widths.reduce((sum, width) => sum + width, 0);
    const flexible = widths.filter(width => !width).length;
    if (flexible) {
      const share = (available - total) / flexible;
      return widths.map((width, i) => width || Math.max(minimum[i], share));
    }
    // Reserve space for columns that reach their minimum before scaling the rest.
    const order = widths.map((_, i) => i).sort((a, b) => minimum[b] / widths[b] - minimum[a] / widths[a]);
    const result = [];
    let remaining = total;
    for (const i of order) {
      result[i] = Math.max(minimum[i], available * widths[i] / remaining);
      available -= result[i];
      remaining -= widths[i];
    }
    return result;
  }

  class TableView {
    constructor(host, reused = false) {
      this.host = host;
      this.name = host.dataset.name;
      this.text = messages[host.lang];
      this.page = 1;
      this.total = null;
      this.requests = {};
      this.sort = null;
      this.filters = {};
      this.displayTarget = null;
      this.pendingTarget = null;
      this.readPending = false;
      this.tree = reused ? host.shadowRoot : host.attachShadow({mode: 'open'});
      if (reused) this.tree.replaceChildren();
      this.reused = reused;
      this.root = element('section', 'grid');
      this.root.lang = host.lang;
      this.root.setAttribute('aria-label', this.name);
      this.api = {name: this.name, root: this.root, refresh: () => this.refresh()};
      this.notice = element('div', 'notice');
      this.notice.setAttribute('role', 'alert');
      this.notice.hidden = true;
      this.toolbar = element('div', 'toolbar');
      this.scroller = element('div', 'scroller');
      this.scroller.tabIndex = 0;
      this.table = element('table');
      this.scroller.append(this.table);
      this.root.append(this.notice, this.toolbar, this.scroller);
      this.buildActions();
      this.buildPager();
      this.ready = this.mount();
    }

    async mount() {
      try {
        await Promise.all(sheets.map(href => loadStyle(this.tree, href)));
      } catch {
        this.tree.append(element('span', '', this.text.styles));
        return false;
      }
      if (!this.host.isConnected) return false;
      this.tree.append(this.root);
      return this.load(1, true, false, !this.reused);
    }

    buildPager() {
      const control = (name, action) => button(name, this.text[name], action);
      this.range = element('span', 'range');
      this.range.setAttribute('aria-live', 'polite');
      this.pager = element('div', 'pager');
      this.pageInput = element('input');
      this.pageInput.inputMode = 'numeric';
      this.pageInput.setAttribute('aria-label', 'Page');
      this.pageInput.onfocus = () => this.pageInput.select();
      this.pageInput.onchange = () => this.go(Number(this.pageInput.value));
      this.pageInput.onkeydown = event => {
        if (event.key === 'Enter') this.pageInput.blur();
        if (event.key === 'Escape') this.pageInput.value = this.page;
      };
      this.choices = element('div', 'choices');
      this.choices.hidden = true;
      this.dropdown = control('pages', () => this.toggleChoices(this.choices.hidden));
      this.dropdown.ariaExpanded = 'false';
      const picker = element('div', 'picker');
      picker.append(this.pageInput, this.dropdown, this.choices);
      picker.onfocusout = event => {
        if (!picker.contains(event.relatedTarget)) this.toggleChoices(false);
      };
      picker.onkeydown = event => {
        if (event.key === 'Escape') {
          this.toggleChoices(false);
          this.dropdown.focus();
        }
      };
      this.pagesLabel = element('span');
      this.first = control('first', () => this.go(1));
      this.previous = control('previous', () => this.go(this.page - 1));
      this.next = control('next', () => this.go(this.page + 1));
      this.last = control('last', () => this.go(this.pages));
      this.pager.append(this.first, this.previous, picker, this.pagesLabel, this.next, this.last);
      const summary = element('div', 'summary');
      summary.append(this.range, this.pager);
      this.toolbar.append(summary);
    }

    toggleChoices(open) {
      this.choices.hidden = !open;
      this.dropdown.ariaExpanded = String(open);
      if (!open) return;
      this.choices.replaceChildren();
      const start = Math.max(1, Math.min(this.page - 5, this.pages - 10));
      for (let n = start; n <= Math.min(this.pages, start + 10); n++) {
        const option = button('option', String(n), () => {
          this.dropdown.focus();
          this.go(n);
        });
        if (n === this.page) option.setAttribute('aria-current', 'page');
        this.choices.append(option);
      }
    }

    go(page) {
      this.toggleChoices(false);
      this.pageInput.value = this.page;
      if (!Number.isSafeInteger(page)) return;
      const limit = this.total === null ? this.page + 1 : this.pages;
      const target = Math.max(1, Math.min(page, limit));
      if (target !== this.page) this.load(target, false);
    }

    buildActions() {
      const group = element('div', 'actions');
      this.search = button('search', this.text.search, () => {
        const open = this.criteria.hidden;
        this.criteria.hidden = !open;
        this.search.ariaExpanded = String(open);
        this.search.title = open ? this.text.closeSearch : this.text.search;
        this.search.setAttribute('aria-label', this.search.title);
        if (open) this.criteria.querySelector('input').focus();
        else this.clearSearch();
      });
      this.search.ariaExpanded = 'false';
      this.search.disabled = true;
      this.refreshButton = button('refresh', this.text.refresh, () => this.refresh());
      // A local request can finish before the first frame. Finish the turn, never delay the rows.
      this.refreshButton.onanimationiteration = () => {
        if (this.refreshButton.ariaBusy !== 'true') this.refreshButton.classList.remove('turning');
      };
      this.reset = button('reset', this.text.reset, () => this.resetWidths());
      this.reset.hidden = true;
      this.clear = button('clear', this.text.clear, () => {
        this.clearSearch();
        this.criteria.querySelector('input').focus();
      });
      this.clear.hidden = true;
      group.append(this.search, this.refreshButton, this.reset);
      this.toolbar.append(group, this.clear);
      this.buildExport();
    }

    buildExport() {
      const panel = element('div', 'downloads');
      const menu = element('div', 'choices formats');
      const trigger = button('export', this.text.export, () => {
        if (this.formats.length === 1) return this.download(this.formats[0]);
        toggle(menu.hidden);
      });
      trigger.append(this.text.export);
      const toggle = open => {
        menu.hidden = !open;
        trigger.ariaExpanded = String(open);
        if (open) menu.querySelector('button:not([hidden])').focus();
      };
      for (const format of ['xlsx', 'pdf']) {
        menu.append(button(format, format === 'pdf' ? 'PDF' : 'Excel (.xlsx)', () => {
          trigger.focus();
          toggle(false);
          this.download(format);
        }));
      }
      panel.onfocusout = event => {
        if (!panel.contains(event.relatedTarget)) toggle(false);
      };
      panel.onkeydown = event => {
        if (event.key === 'Escape') {
          toggle(false);
          trigger.focus();
        }
      };
      this.exportButton = trigger;
      this.setFormats = formats => {
        this.formats = formats;
        panel.hidden = !formats.length;
        trigger.disabled = this.exporting || this.readPending || !this.rowCount;
        trigger.classList.toggle('multiple', formats.length > 1);
        for (const item of menu.children) item.hidden = !formats.includes(item.className);
        toggle(false);
      };
      panel.append(trigger, menu);
      this.toolbar.append(panel);
      this.setFormats([]);
    }

    async download(format) {
      if (this.exporting || this.readPending || this.locked || !this.rowCount || !this.formats.includes(format)) return;
      this.exporting = this.exportButton.disabled = true;
      this.exportButton.ariaBusy = 'true';
      this.notice.hidden = true;
      const active = () => this.host.isConnected && !this.locked;
      try {
        // Serializing the request here captures the filters and order at the click.
        const data = await this.request('export', {
          format, search: this.displayTarget.filters, sort: this.displayTarget.sort,
        });
        if (!data || !active()) return;
        let exportFile;
        try {
          ({exportFile} = await import(new URL('export.js', script.src)));
        } catch {
          this.error(this.text.moduleReload);
          return;
        }
        await exportFile(format, data, this.api, cellValue, active);
      } catch (error) {
        if (this.debug) console.error(error);
        if (active()) this.error(error?.moduleFailed ? this.text.workerRetry
          : error?.message === 'unsupported-pdf-text' ? this.text.pdfText : this.text.exportFailed);
      } finally {
        this.exporting = false;
        this.exportButton.disabled = this.readPending || !this.rowCount;
        this.exportButton.removeAttribute('aria-busy');
      }
    }

    clearSearch() {
      if (!this.clear.hidden) {
        for (const input of this.criteria.querySelectorAll('input')) input.value = '';
        this.applySearch();
      }
    }

    applySearch() {
      const inputs = Array.from(this.criteria.querySelectorAll('input'));
      this.filters = Object.fromEntries(inputs.filter(input => input.value !== '')
        .map(input => [input.name, input.value]));
      this.clear.hidden = Object.keys(this.filters).length === 0;
      this.search.classList.toggle('active', !this.clear.hidden);
      this.load(1, true);
    }

    sortBy(field) {
      const current = this.sort?.field === field ? this.sort.direction : null;
      this.sort = current === 'desc' ? null : {field, direction: current === 'asc' ? 'desc' : 'asc'};
      this.load(1, false);
    }

    refresh() {
      return this.load(this.pendingTarget?.page ?? this.page, true, true);
    }

    setAvailability() {
      if (this.exportButton) this.exportButton.disabled = this.exporting || this.readPending || !this.rowCount;
      if (this.editor) {
        this.editor.add.disabled = this.readPending;
        this.table.querySelectorAll('tbody .edit').forEach(item => item.disabled = this.readPending);
      }
    }

    retryRead() {
      const target = this.pendingTarget;
      if (target) return this.load(target.page, true, true, false, target);
      return this.refresh();
    }

    cancelRequests() {
      for (const request of Object.values(this.requests)) request.abort();
    }

    async request(operation, options, initial = false) {
      this.requests[operation]?.abort();
      const controller = new AbortController();
      this.requests[operation] = controller;
      const active = () => !controller.signal.aborted && this.host.isConnected && !this.locked;
      const exporting = operation === 'export';
      const saving = operation === 'save';
      const failure = saving ? this.text.unconfirmed : exporting ? this.text.exportFailed : this.text.failure;
      const retry = !exporting && !saving;
      try {
        const response = initial ? null : await fetch(new URL('data.php', script.src), {
          method: 'POST', mode: 'same-origin', redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'X-Grid-Name': encodeURIComponent(this.name),
            'X-Grid-Instance': this.host.dataset.instance,
          },
          body: JSON.stringify({operation, search: this.filters, ...options}), signal: controller.signal,
        });
        if (!active()) return;
        const lock = {401: this.text.expired, 403: this.text.denied, 410: this.text.gone}[response?.status];
        if (lock) {
          this.locked = true;
          this.cancelRequests();
          this.editor?.lock();
          this.table.replaceChildren();
          this.toolbar.hidden = this.scroller.hidden = true;
          this.error(lock);
          return;
        }
        const data = initial ? firstPage(this.host) : await response.json();
        if (!active()) return;
        if (initial ? data.reference : !response.ok) {
          const reference = data.reference ? ' (' + data.reference + ')' : '';
          this.error(data.detail || failure + reference, retry && !!this.host.dataset.instance);
          return;
        }
        if (saving) {
          const errors = data.errors && typeof data.errors === 'object' && Object.keys(data.errors).length;
          if (!errors && !(typeof data.saved === 'string' && data.saved.length)) throw new Error();
          if (!errors && data.refresh && !validPage(data.refresh)) {
            data.refresh = null;
            data.refreshError = {};
          }
          return data;
        }
        const valid = operation === 'count' ? Number.isSafeInteger(data.total) && data.total >= 0
          : Array.isArray(data.rows) && Array.isArray(data.columns)
            && (exporting ? data.rows.length === data.total && data.total > 0 : validPage(data));
        if (!valid) throw new Error();
        if (data.write && !this.editor) {
          let Editor;
          try {
            ({Editor} = await import(new URL('editor.js', script.src)));
          } catch {
            if (active()) this.error(this.text.moduleReload);
            return;
          }
          if (!active()) return;
          this.editor = new Editor(this, button, element);
        }
        return data;
      } catch {
        if (active()) this.error(failure, retry);
      } finally {
        if (this.requests[operation] === controller) delete this.requests[operation];
      }
    }

    async load(page, recount, refreshing = false, initial = false, retryTarget = null) {
      if (!this.root.isConnected || this.locked || this.editor?.draft) return false;
      const target = retryTarget || {page, filters: {...this.filters}, sort: this.sort && {...this.sort}};
      this.pendingTarget = target;
      this.readPending = true;
      this.setAvailability();
      if (recount) {
        this.requests.count?.abort();
        delete this.requests.count;
        this.total = null;
      }
      this.toggleChoices(false);
      this.refreshButton.setAttribute('aria-busy', String(refreshing));
      if (refreshing) this.refreshButton.classList.add('turning');
      this.root.setAttribute('aria-busy', 'true');
      this.notice.hidden = true;
      const data = await this.request('page', {
        page: target.page, search: target.filters, sort: target.sort, count: false, ...this.editor?.lookup(),
      }, initial);
      if (this.pendingTarget !== target) return false;
      if (this.requests.page) return false;
      this.refreshButton.removeAttribute('aria-busy');
      this.root.removeAttribute('aria-busy');
      if (this.locked) return false;
      if (!data) {
        this.unavailable();
        return false;
      }
      return this.showPage(data, null, target);
    }

    showPage(data, failure, target = {page: this.page, filters: {...this.filters}, sort: this.sort}) {
      if (!data) return this.pageError(failure);
      try {
        this.page = data.page;
        this.pageSize = data.pageSize;
        this.rowCount = data.rows.length;
        this.debug = data.debug;
        this.setFormats(data.formats);
        if (data.total !== null) {
          this.requests.count?.abort();
          this.total = data.total;
        }
        this.updatePager();
        this.applyLayout(data.layout);
        this.renderTable(data.columns, data.rows);
        this.editor?.render(data);
        if (data.onLoad) callback(data.onLoad)(this.api);
      } catch (error) {
        if (data.debug) console.error(error);
        return this.pageError();
      }
      this.displayTarget = {...target, page: data.page};
      this.pendingTarget = null;
      this.readPending = false;
      this.setAvailability();
      if (this.total === null && !this.requests.count) this.loadTotal();
      return true;
    }

    pageError(failure) {
      this.pendingTarget ??= {page: this.page, filters: {...this.filters}, sort: this.sort};
      this.readPending = true;
      this.unavailable();
      const reference = failure?.reference ? ' (' + failure.reference + ')' : '';
      this.error(failure?.detail || this.text.failure + reference, true);
      return false;
    }

    unavailable() {
      this.requests.count?.abort();
      this.total = null;
      this.rowCount = 0;
      this.table.tBodies[0]?.remove();
      if (this.editor) this.editor.add.hidden = true;
      this.range.textContent = '';
      this.pager.hidden = true;
      this.setAvailability();
    }

    async loadTotal() {
      const target = this.displayTarget;
      const data = await this.request('count', {search: target.filters});
      if (!data || this.locked || this.displayTarget !== target || this.readPending) return;
      this.total = data.total;
      this.updatePager();
    }

    error(message, retry = false) {
      this.notice.replaceChildren(element('span', '', message));
      if (retry) this.notice.append(button('retry', this.text.retry, () => this.retryRead()));
      this.notice.hidden = false;
    }

    updatePager() {
      const {page, total, pageSize, rowCount} = this;
      const known = total !== null;
      this.pages = known && pageSize ? Math.max(1, Math.ceil(total / pageSize)) : 1;
      this.pager.hidden = !pageSize;
      this.pageInput.value = page;
      this.pageInput.style.width = (Math.max(2, String(this.pages).length) + 1) + 'ch';
      this.pagesLabel.textContent = this.text.of + ' ' + (known ? this.pages : '…');
      this.first.disabled = this.previous.disabled = page === 1;
      this.next.disabled = known && page >= this.pages;
      this.last.disabled = !known || page >= this.pages;
      this.dropdown.disabled = this.pageInput.disabled = !known || this.pages === 1;
      const start = (page - 1) * pageSize;
      const range = rowCount ? (start + 1) + '–' + (start + rowCount) : '0';
      this.range.textContent = range + ' ' + this.text.of + ' ' + (known ? total : '…');
    }

    applyLayout(layout) {
      this.root.classList.toggle('striped', layout.striped !== false);
      if (layout.width) this.root.style.maxWidth = layout.width + 'px';
      for (const [setting, token] of Object.entries(sizes)) {
        if (setting in layout) {
          this.root.style.setProperty('--grid-' + token, layout[setting] + (setting === 'lineHeight' ? '' : 'px'));
        }
      }
    }

    buildColumns(columns) {
      const widths = element('colgroup');
      const head = element('thead');
      const header = head.insertRow();
      this.criteria = head.insertRow();
      this.criteria.className = 'criteria';
      this.criteria.hidden = this.search.ariaExpanded !== 'true';
      this.criteria.oninput = () => this.applySearch();
      for (const column of columns) {
        widths.append(element('col'));
        const th = element('th');
        th.scope = 'col';
        header.append(th);
        const cell = this.criteria.insertCell();
        if (column.dynamic) {
          th.append(element('span', 'heading', column.title));
          continue;
        }
        const label = column.title || column.field;
        const sort = button('sort', label, () => this.sortBy(column.field));
        sort.replaceChildren(element('span', '', column.title));
        th.append(sort);

        const input = element('input');
        input.type = 'search';
        input.name = column.field;
        if (Object.hasOwn(this.filters, column.field)) input.value = this.filters[column.field];
        input.autocomplete = 'off';
        input.title = label + ' · ' + this.text.prefix;
        input.setAttribute('aria-label', input.title);
        cell.append(input);
      }
      this.table.replaceChildren(widths, head);
      this.search.disabled = !this.criteria.querySelector('input');
      this.setupWidths(columns, widths.children, header.cells);
    }

    setupWidths(columns, cols, headings) {
      const minWidth = 90;
      const defaults = columns.map(c => c.width || 0);
      const minimum = defaults.map(width => Math.min(minWidth, width || minWidth));
      let manual, resizedAt, current;

      const availableWidth = () => Math.max(1, this.scroller.getBoundingClientRect().width - (this.actionWidth || 0));
      const fit = () => {
        const available = availableWidth();
        current = manual && available === resizedAt ? manual : fitColumns(manual || defaults, minimum, available);
        let total = 0;
        current.forEach((width, i) => {
          total += width;
          cols[i].style.width = width + 'px';
          if (grips[i]) grips[i].setAttribute('aria-valuenow', Math.round(width));
        });
        this.table.style.width = (total + (this.actionWidth || 0)) + 'px';
      };
      const grips = columns.slice(0, -1).map((column, i) => {
        const grip = element('span', 'grip');
        grip.role = 'separator';
        grip.ariaOrientation = 'vertical';
        grip.setAttribute('aria-valuemin', minimum[i]);
        grip.tabIndex = 0;
        grip.ariaLabel = grip.title = this.text.resize + ' · ' + (column.title || column.field);
        headings[i].append(grip);

        const resize = (start, delta) => {
          manual = start.slice();
          manual[i] = Math.max(minimum[i], start[i] + delta);
          let remaining = manual[i] - start[i];
          resizedAt = availableWidth();
          if (remaining < 0) {
            const overflow = start.reduce((sum, width) => sum + width, 0) - resizedAt;
            remaining = Math.min(0, remaining + Math.max(0, overflow));
          }
          // Take space from the next columns first. Overflow only inside the table.
          for (let j = i + 1; j < manual.length && remaining; j++) {
            const take = Math.min(remaining, manual[j] - minimum[j]);
            manual[j] -= take;
            remaining -= take;
          }
          this.reset.hidden = false;
          fit();
        };
        grip.onpointerdown = event => {
          if (event.button !== 0 || !event.isPrimary) return;
          const start = current;
          grip.setPointerCapture(event.pointerId);
          grip.onpointermove = move => resize(start, move.clientX - event.clientX);
          grip.onlostpointercapture = () => grip.onpointermove = null;
        };
        grip.onkeydown = event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            resize(current, event.key === 'ArrowLeft' ? -8 : 8);
          }
        };
        return grip;
      });
      this.fitWidths = fit;
      this.resetWidths = () => {
        manual = null;
        this.reset.hidden = true;
        fit();
      };
      this.resetWidths();
      this.observer?.disconnect();
      this.observer = new ResizeObserver(fit);
      this.observer.observe(this.scroller);
    }

    renderTable(columns, rows) {
      // Keep the inputs mounted while a response arrives, including caret and focus.
      const definition = JSON.stringify(columns);
      if (this.definition !== definition) {
        this.definition = definition;
        this.buildColumns(columns);
      }
      const headings = this.table.tHead.rows[0].cells;
      columns.forEach(({field}, index) => {
        const direction = this.sort?.field === field ? this.sort.direction : null;
        if (direction) headings[index].setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
        else headings[index].removeAttribute('aria-sort');
      });
      const body = element('tbody');
      for (const row of rows) {
        const tr = body.insertRow();
        for (const column of columns) {
          const td = tr.insertCell();
          const value = cellValue(column, row, this.api);
          if (value instanceof Element) {
            td.append(value);
          } else {
            td.textContent = value ?? '';
            if (td.textContent) td.title = td.textContent;
          }
          if (column.align) td.style.textAlign = column.align;
        }
      }
      if (!rows.length) {
        const td = body.insertRow().insertCell();
        td.colSpan = columns.length;
        td.className = 'empty';
        td.textContent = this.text.empty;
      }
      if (this.table.tBodies.length) this.table.tBodies[0].replaceWith(body);
      else this.table.append(body);
    }
  }

  function removedHosts(records) {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (!(node instanceof Element)) continue;
        const hosts = node.matches('php-grid') ? [node] : node.querySelectorAll('php-grid');
        for (const host of hosts) {
          if (!ownedHosts.has(host)) continue;
          detachedHosts.add(host);
          const instance = instances.get(host.dataset.name);
          if (instance?.host !== host) continue;
          instance.cancelRequests();
          instance.observer?.disconnect();
          instances.delete(host.dataset.name);
        }
      }
    }
  }

  const lifecycle = new MutationObserver(removedHosts);
  lifecycle.observe(document, {childList: true, subtree: true});

  function init(container = document) {
    removedHosts(lifecycle.takeRecords());
    for (const [name, instance] of instances) {
      if (!instance.host.isConnected) {
        instance.cancelRequests();
        instance.observer?.disconnect();
        detachedHosts.add(instance.host);
        instances.delete(name);
      }
    }
    const hosts = container.matches?.('php-grid') ? [container] : container.querySelectorAll('php-grid');
    const ready = [];
    for (const host of hosts) {
      if (instances.get(host.dataset.name)?.host === host) continue;
      if (host.shadowRoot && !detachedHosts.has(host)) continue;
      const name = host.dataset.name;
      if (instances.has(name)) {
        if (ownedHosts.has(host)) host.shadowRoot.replaceChildren(element('span', '', messages[host.lang].duplicate));
        else host.textContent = messages[host.lang].duplicate;
        continue;
      }
      const reused = detachedHosts.has(host);
      detachedHosts.delete(host);
      ownedHosts.add(host);
      const view = new TableView(host, reused);
      instances.set(name, view);
      ready.push(view.ready);
    }
    return Promise.all(ready);
  }

  window.AstraGrid = {
    init,
    async refresh(name) {
      const view = instances.get(name);
      if (!view) return false;
      await view.ready;
      return view.refresh();
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init(), {once: true});
  else init();
})();
