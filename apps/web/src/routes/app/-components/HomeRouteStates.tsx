import { Link } from "@tanstack/react-router";
import { m } from "#/paraglide/messages";
import { AppBrand } from "../../../components/AppBrand";
import { Page } from "../../../components/norte/PageLayout";
import { Button, buttonVariants } from "../../../components/ui/button";

export function DashboardLocked() {
  return (
    <div className="flex min-h-dvh flex-col bg-background md:bg-surface-sunken">
      <header className="flex h-20 items-center px-6">
        <AppBrand href="/app" />
      </header>
      <main id="main" className="flex flex-1 flex-col items-center justify-center px-6 pb-20">
        <div className="flex w-full max-w-[342px] flex-col gap-7 text-center md:max-w-[438px] md:rounded-lg md:border md:border-border md:bg-background md:p-12">
          <div className="flex flex-col gap-4">
            <h1 className="text-display text-[30px] font-medium tracking-[-0.6px] text-foreground">
              {m.dashboard_locked_title({}, { locale: "es" })}
            </h1>
            <p className="text-[15px] leading-[1.6] text-muted-foreground">
              {m.dashboard_locked_description({}, { locale: "es" })}
            </p>
          </div>
          <Link
            to="/link/whatsapp"
            className={buttonVariants({ size: "lg", className: "w-full" })}
          >
            {m.dashboard_locked_cta({}, { locale: "es" })}
          </Link>
        </div>
      </main>
    </div>
  );
}

export function HomeWithoutGoals({ capacity }: { capacity: string }) {
  return (
    <Page wide={false}>
      <section className="flex flex-col gap-6 rounded-lg border border-border bg-background p-6">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-body-sm text-muted-foreground">
            {m.dashboard_capacity_title({}, { locale: "es" })}
          </h1>
          <p className="m-0 text-display text-[36px] text-foreground">{capacity}</p>
        </div>
        <div className="flex flex-col items-start gap-3">
          <p className="m-0 text-body-sm text-muted-foreground">
            {m.dashboard_no_goals({}, { locale: "es" })}
          </p>
          <Link to="/app/goals" className={buttonVariants()}>
            {m.dashboard_first_goal({}, { locale: "es" })}
          </Link>
        </div>
      </section>
    </Page>
  );
}

export function HomeLoading() {
  return (
    <div className="w-full px-5 py-12">
      <p role="status" className="text-body-sm text-muted-foreground">
        Cargando hoja de ruta...
      </p>
    </div>
  );
}

export function HomeError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="w-full px-5 py-12">
      <div
        role="alert"
        className="rounded-lg bg-negative-soft p-6 text-center"
      >
        <h1 className="text-title text-foreground">
          No pudimos cargar tu hoja de ruta
        </h1>
        <p className="mt-2 text-body-sm text-muted-foreground">
          Volvé a intentarlo para ver tu planificación.
        </p>
        <Button type="button" className="mt-4" onClick={onRetry}>
          Reintentar
        </Button>
      </div>
    </div>
  );
}
