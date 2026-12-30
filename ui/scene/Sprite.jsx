export const Sprite = ({ icons }) =>
  icons.map(({ name, size, body }) => (
    <symbol key={name} id={name} viewBox={`0 0 ${size} ${size}`} dangerouslySetInnerHTML={{ __html: body }} />
  ))
