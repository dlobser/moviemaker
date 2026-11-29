import { Plus, Star, Trash2 } from 'lucide-react';
import '../looks.css';

/** "Shot 1, Shot 2 and 3 more" */
function nameSome(entries, limit = 3) {
  const names = entries.map(entry => entry.shotName || 'Untitled shot');
  if (names.length <= limit) return names.join(', ');
  return `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;
}

/**
 * The looks of the asset in the editor, as tabs.
 *
 * An asset is one identity (its tag, name and full description) with one or
 * more looks: what its tag expands to in a shot, and the images that travel
 * with it. Everything under the tabs in the editor belongs to the look that
 * is open. Switching tabs saves the look on screen first; the editor does
 * that, this only asks.
 *
 * `looks` is the asset's own list (empty for an asset not saved yet), `usage`
 * maps a look id to the shots that use it, and `name` is the open look's name
 * as it is being edited.
 */
export default function LookTabs({
  looks, activeLookId, defaultLookId, usage = {}, name, tag,
  onName, onSwitch, onAdd, onMakeDefault, onDelete
}) {
  const shown = looks.length > 0 ? looks : [{ id: null, name: name || 'Default' }];
  const openId = looks.length > 0 ? activeLookId : null;
  const isDefault = looks.length === 0 || openId === defaultLookId;
  const users = usage[openId] || [];

  return (
    <div className="look-tabs">
      <div className="look-tabs-row" role="tablist" aria-label="Looks of this asset">
        {shown.map(look => {
          const open = look.id === openId;
          const count = (usage[look.id] || []).length;
          return (
            <button
              key={look.id || 'new'}
              type="button"
              role="tab"
              aria-selected={open}
              className={`look-tab ${open ? 'active' : ''}`}
              onClick={() => !open && onSwitch(look.id)}
              title={open ? 'The look being edited' : `Save this look and open "${look.name}"`}
            >
              {(look.id === defaultLookId || looks.length === 0) && <Star size={11} aria-label="Default look" />}
              <span className="look-tab-name">{open ? (name || look.name) : look.name}</span>
              {looks.length > 0 && <span className="look-tab-count" title={`${count} shot${count === 1 ? '' : 's'}`}>{count}</span>}
            </button>
          );
        })}
        <button
          type="button"
          className="look-tab look-tab-add"
          onClick={onAdd}
          title="Save this look, then start another as a copy of it"
        >
          <Plus size={12} /> New look
        </button>
      </div>

      <div className="look-tabs-detail">
        <input
          type="text"
          className="input-field look-name-input"
          value={name}
          onChange={(e) => onName(e.target.value)}
          placeholder="Default"
          aria-label="Name of this look"
        />
        {isDefault ? (
          <span className="look-default-note"><Star size={11} /> What a bare &lt;{tag || 'Tag'}&gt; means</span>
        ) : (
          <button type="button" className="btn btn-secondary look-action" onClick={onMakeDefault} title={`Make this what a bare <${tag || 'Tag'}> means`}>
            <Star size={12} /> Make default
          </button>
        )}
        {looks.length > 1 && (
          <button type="button" className="btn btn-danger look-action" onClick={onDelete} title="Delete this look. Its image files stay in the library.">
            <Trash2 size={12} />
          </button>
        )}
      </div>

      <span className="input-help look-tabs-help">
        {looks.length === 0
          ? 'A look is how the asset appears: what its tag expands to in a shot, and its images. Add another for a costume change or a different time of day.'
          : users.length === 0
            ? (isDefault
              ? 'No shot uses this look yet.'
              : 'No shot uses this look yet. A shot picks a look in its Generate dialog.')
            : `Used by ${nameSome(users)}.`}
        {' '}The tag, name and full description above are shared by every look; what follows belongs to this one.
      </span>
    </div>
  );
}
