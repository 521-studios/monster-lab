import { useState } from 'react'

// Saves on Enter or when you leave the field. A blank one goes back to what it was.
export default function NameField({ label = 'Name', name, maxLength = 200, onRename, ...props }) {
  const [value, setValue] = useState(name)
  const save = () => {
    const to = value.trim()
    if (!to) setValue(name)
    else if (to !== name) onRename(to)
  }
  return (
    <label className="name-field">
      <span>{label}</span>
      <input {...props} data-was={name} value={value} maxLength={maxLength} onChange={(e) => setValue(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </label>
  )
}
