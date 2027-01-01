const messages = {
  fr: {
    add: 'Ajouter', edit: 'Modifier', save: 'Enregistrer', cancel: 'Annuler', close: 'Fermer',
    required: 'Ce champ est obligatoire.', invalid: 'Valeur invalide.', tooLong: 'Texte trop long.',
    added: 'Enregistrement ajouté.', edited: 'Modifications enregistrées.',
    mixedLines: 'Ce champ contient différents types de sauts de ligne. Modifiez-le hors de la grille.',
    current: 'valeur actuelle',
    view: 'Voir la ligne', clear: 'Effacer les recherches et voir la ligne',
    filtered: 'La ligne ne correspond pas à la recherche.', outside: 'La ligne est hors de cette liste.',
    validationFailed: 'Impossible de vérifier les données. Réessayez.',
  },
  en: {
    add: 'Add', edit: 'Edit', save: 'Save', cancel: 'Cancel', close: 'Dismiss',
    required: 'This field is required.', invalid: 'Invalid value.', tooLong: 'Value is too long.',
    added: 'Record added.', edited: 'Changes saved.',
    mixedLines: 'This field has mixed line endings. Edit it outside the grid.',
    current: 'current value',
    view: 'View record', clear: 'Clear searches and view record',
    filtered: 'The record does not match your search.', outside: 'The record is outside this list.',
    validationFailed: 'Unable to check the values. Try again.',
  },
};

function lineEnding(value) {
  const kinds = new Set(value.match(/\r\n|\r|\n/g));
  return kinds.size > 1 ? null : kinds.values().next().value || '\n';
}

function control(column, rule, value, text, adding) {
  const choices = Object.entries(rule.choices);
  const raw = value == null ? '' : String(value);
  const multiline = !choices.length && rule.type === 'text'
    && (rule.multiline || /[\r\n]/.test(raw));
  const fractional = rule.type === 'datetime' && /\.\d*[1-9]\d*$/.test(raw);
  const input = document.createElement(choices.length ? 'select' : multiline ? 'textarea' : 'input');
  input.name = column.field;
  input.ariaLabel = column.title || column.field;
  input.autocomplete = 'off';
  input.required = !!rule.required;
  if (choices.length) {
    input.add(new Option('', ''));
    for (const [key, label] of choices) input.add(new Option(label, key));
    if (!adding && raw && !Object.hasOwn(rule.choices, raw)) {
      input.add(new Option(raw + ' (' + text.current + ')', raw));
    }
  } else {
    if (rule.type === 'integer') input.inputMode = 'numeric';
    if (rule.type === 'number') input.inputMode = 'decimal';
    if (rule.type === 'date') input.type = 'date';
    if (rule.type === 'datetime' && !fractional) {
      input.type = 'datetime-local';
      input.step = '1';
    }
    if (fractional) input.placeholder = 'YYYY-MM-DD HH:MM:SS.' + 'f'.repeat(rule.fraction);
    if (multiline) {
      input.rows = 2;
      input.lineEnding = lineEnding(raw);
      if (input.lineEnding === null) {
        input.readOnly = true;
        input.originalValue = raw;
      }
    }
  }
  input.value = input.type === 'datetime-local' ? raw.replace(/\.0+$/, '').replace(' ', 'T') : raw;
  return input;
}

function read(input) {
  if (input.readOnly && input.originalValue !== undefined) return input.originalValue;
  const value = input.value;
  if (input.tagName === 'TEXTAREA') return input.lineEnding === '\n'
    ? value : value.replaceAll('\n', input.lineEnding);
  if (input.type !== 'datetime-local' || !value) return value;
  return value.replace('T', ' ') + (value.length === 16 ? ':00' : '');
}

export class Editor {
  constructor(view, button, element) {
    this.view = view;
    this.button = button;
    this.element = element;
    this.text = messages[view.host.lang];
    this.add = button('add', this.text.add, () => this.start(this.add));
    this.add.append(this.text.add);
    view.toolbar.prepend(this.add);
    this.feedback = element('div', 'feedback');
    this.feedback.setAttribute('role', 'status');
    this.feedback.hidden = true;
    view.scroller.before(this.feedback);
  }

  actions(show) {
    const view = this.view;
    const table = view.table;
    if (show && !table.querySelector('col.ops')) {
      const col = this.element('col', 'ops');
      view.actionWidth = 80;
      col.style.width = '80px';
      view.scroller.style.scrollPaddingRight = col.style.width;
      table.querySelector('colgroup').append(col);
      const header = this.element('th', 'ops');
      header.ariaLabel = this.text.edit;
      table.tHead.rows[0].append(header);
      view.criteria.insertCell().className = 'ops';
      view.fitWidths();
    } else if (!show && view.actionWidth) {
      table.querySelectorAll('col.ops, thead .ops').forEach(cell => cell.remove());
      view.scroller.style.scrollPaddingRight = '';
      view.actionWidth = 0;
      view.fitWidths();
    }
  }

  actionWidth(buttons = []) {
    const width = Math.max(80, 2 + Array.from(buttons).reduce((sum, item) => {
      const style = getComputedStyle(item);
      return sum + item.getBoundingClientRect().width
        + parseFloat(style.marginLeft || 0) + parseFloat(style.marginRight || 0);
    }, 0));
    const view = this.view;
    view.actionWidth = Math.ceil(width);
    const column = view.table.querySelector('col.ops');
    if (column) column.style.width = view.actionWidth + 'px';
    view.scroller.style.scrollPaddingRight = view.actionWidth + 'px';
    view.fitWidths();
  }

  render({columns, rows, write}) {
    this.config = write;
    this.columns = columns;
    this.rows = rows;
    this.add.hidden = !write?.add.length;
    this.actions(!!write?.edit.length);
    const body = this.view.table.tBodies[0];
    if (write?.edit.length) {
      if (!rows.length) body.querySelector('.empty').colSpan = columns.length + 1;
      rows.forEach((_, i) => {
        const cell = body.rows[i].insertCell();
        cell.className = 'ops';
        const edit = this.button('edit', this.text.edit, () => this.start(edit, i));
        cell.append(edit);
      });
    }
    if (write && this.saved?.pending) this.confirm(write.position);
    else this.dismiss();
  }

  start(trigger, index) {
    const view = this.view;
    if (this.draft || view.locked || view.requests.page || !view.table.tBodies.length) return;
    this.dismiss();
    view.notice.hidden = true;
    const adding = index === undefined;
    const mode = adding ? 'add' : 'edit';
    const body = view.table.tBodies[0];
    this.actions(true);
    const row = adding ? body.insertRow(0) : body.rows[index];
    const original = Array.from(row.cells);
    const fields = [];
    const paused = [view.toolbar, view.table.tHead, ...Array.from(body.rows).filter(r => r !== row)];
    if (adding && !this.rows.length) body.rows[1].hidden = true;
    row.classList.add('editing');
    this.columns.forEach((column, i) => {
      const field = column.field;
      if (!this.config[mode].includes(field)) {
        const cell = adding ? row.insertCell() : original[i];
        if (!cell.inert) paused.push(cell);
        return;
      }
      const rule = this.config.rules[field];
      const input = control(column, rule, adding ? rule.default : this.rows[index][field], this.text, adding);
      const cell = this.element('td', 'field');
      if (adding) row.append(cell);
      else original[i].replaceWith(cell);
      const error = this.element('small');
      error.id = 'error-' + i;
      if (input.readOnly) error.textContent = this.text.mixedLines;
      input.setAttribute('aria-describedby', error.id);
      input.oninput = () => {
        input.removeAttribute('aria-invalid');
        error.textContent = '';
      };
      cell.append(input, error);
      fields.push({input, error, rule, initial: read(input)});
    });
    const buttons = this.element('td', 'ops');
    if (adding) row.append(buttons);
    else original.at(-1).replaceWith(buttons);
    buttons.append(this.button('save', this.text.save, () => this.save()),
      this.button('cancel', this.text.cancel, () => this.finish()));
    this.actionWidth(buttons.querySelectorAll('button'));
    row.onkeydown = event => {
      if (event.isComposing || this.draft.saving) return;
      if (event.key === 'Escape') this.finish();
      else if (event.key === 'Enter' && event.target.tagName === 'INPUT') this.save();
      else return;
      event.preventDefault();
    };
    for (const node of paused) node.inert = true;
    this.draft = {mode, row, original, fields, paused, trigger, record: this.config.records[index]};
    view.scroller.scrollLeft = 0;
    fields[0].input.focus();
  }

  finish() {
    const {mode, row, original, paused, trigger} = this.draft;
    this.draft = null;
    this.view.notice.hidden = true;
    for (const node of paused) node.inert = false;
    if (mode === 'add') {
      row.remove();
      if (!this.rows.length) this.view.table.tBodies[0].rows[0].hidden = false;
      this.actions(!!this.config.edit.length);
    } else {
      row.onkeydown = null;
      row.classList.remove('editing');
      row.replaceChildren(...original);
    }
    if (this.view.actionWidth) this.actionWidth();
    trigger.focus({preventScroll: true});
  }

  errors(errors) {
    let first;
    for (const {input, error} of this.draft.fields) {
      const raw = Object.hasOwn(errors, input.name) ? errors[input.name] : '';
      const message = typeof raw === 'string' && raw.trim() ? raw : '';
      error.textContent = message;
      input.ariaInvalid = message ? 'true' : 'false';
      if (message) first ??= input;
    }
    if (first) {
      first.focus();
      // On narrow grids the sticky Save and Cancel buttons can cover a focused input.
      first.parentElement.scrollIntoView({block: 'nearest', inline: 'center'});
    }
    if (!first && Object.keys(errors).length) {
      this.view.error(this.text.validationFailed);
      this.draft.fields[0]?.input.focus();
      return true;
    }
    return !!first;
  }

  async save() {
    const draft = this.draft;
    if (!draft || draft.saving) return;
    const {mode, fields, record, row} = draft;
    const values = Object.create(null);
    const errors = Object.create(null);
    for (const {input, rule, initial} of fields) {
      const value = read(input);
      if (mode === 'edit' && (input.readOnly || value === initial && !input.validity.badInput)) continue;
      values[input.name] = value;
      const blank = !value.trim();
      if (blank && rule.required) errors[input.name] = this.text.required;
      else if (blank && rule.type !== 'text' && !rule.nullable) errors[input.name] = this.text.invalid;
      else if (!blank && rule.maxLength && [...value].length > rule.maxLength) errors[input.name] = this.text.tooLong;
      else if (!input.validity.valid || (!blank && (
        (rule.type === 'integer' && !/^-?\d+$/.test(value)) ||
        (rule.type === 'number' && !/^-?\d+(\.\d+)?$/.test(value)) ||
        (rule.type === 'datetime' && input.type !== 'datetime-local' &&
          !new RegExp('^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}\\.\\d{' + rule.fraction + '}$').test(value))
      ))) errors[input.name] = this.text.invalid;
    }
    if (this.errors(errors)) return;
    if (!Object.keys(values).length) return this.finish();
    this.view.notice.hidden = true;
    draft.saving = true;
    row.ariaBusy = 'true';
    const controls = row.querySelectorAll('.field input, .field select, .field textarea, .ops button');
    for (const node of controls) node.disabled = true;
    const data = await this.view.request('save', {
      mode, record, values, token: this.config.token, page: this.view.page, sort: this.view.sort,
    });
    if (this.draft !== draft || !this.view.host.isConnected) return;
    for (const node of controls) node.disabled = false;
    draft.saving = false;
    row.removeAttribute('aria-busy');
    if (!data) return;
    if (data.errors) return this.errors(data.errors);
    this.finish();
    this.saved = {reference: data.saved, pending: true};
    this.message = mode === 'add' ? this.text.added : this.text.edited;
    this.confirm();
    this.view.showPage(data.refresh, data.refreshError);
    if (mode === 'edit') {
      const focus = this.view.table.querySelector('tr.saved .edit')
        || this.view.notice.querySelector('.retry') || this.feedback;
      if (focus === this.feedback) focus.tabIndex = -1;
      focus.focus({preventScroll: true});
    }
  }

  lookup() {
    if (this.saved?.pending) return {saved: this.saved.reference, locate: !!this.saved.locate};
  }

  confirm(position) {
    const view = this.view;
    const text = this.text;
    const label = position === 'outside' || position === 'filtered' ? ' ' + text[position] : '';
    this.feedback.replaceChildren(this.element('span', '', this.message + label));
    this.feedback.hidden = false;
    if (Number.isInteger(position)) {
      const row = view.table.tBodies[0].rows[position];
      row.classList.add('saved');
      if (this.saved.locate) row.scrollIntoView({block: 'nearest'});
    } else if (position === 'other' || position === 'filtered') {
      const clear = position === 'filtered';
      this.feedback.append(this.button('view', clear ? text.clear : text.view, () => {
        this.saved.pending = this.saved.locate = true;
        if (clear) view.clearSearch();
        else view.load(view.page, false);
      }));
    }
    if (position !== undefined) this.saved.pending = false;
    this.feedback.append(this.button('cancel', text.close, () => this.dismiss()));
  }

  dismiss() {
    this.saved = null;
    this.feedback.hidden = true;
    this.view.table.querySelector('tr.saved')?.classList.remove('saved');
  }

  lock() {
    this.dismiss();
    this.config = this.draft = this.rows = null;
  }
}
