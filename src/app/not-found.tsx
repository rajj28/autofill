import { Button } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-5 py-24">
      <h1>Page not found</h1>
      <p className="mt-1 mb-6 text-soft">It doesn’t exist, or its owner has made it private.</p>
      <Button href="/">Go home</Button>
    </main>
  );
}
