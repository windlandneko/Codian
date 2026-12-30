export function Names({ line }) {
  return (
    <>
      {line.items.map(({ id, name }, i) => (
        <tspan key={id}>
          {i > 0 && ', '}
          <tspan data-go={id}>{name}</tspan>
        </tspan>
      ))}
      {line.suffix}
    </>
  )
}
