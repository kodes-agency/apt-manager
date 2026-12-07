import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({ component: Landing })

function Landing() {
  return (
    <main className="landing">
      <h1>Elegance Expo</h1>
      <p>Please open the personal link from your booking chat.</p>
      <p lang="bg">Моля, отворете личния линк от чата на резервацията си.</p>
    </main>
  )
}
