import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { ArrowLeft } from "lucide-react";
import "./auth.css";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <main className="auth-screen">
      <section className="auth-card border bg-card p-7 text-center">
        <img src="/cinegeek-mark.svg" alt="CineGeek" width="56" height="56" className="mx-auto mb-6 rounded-2xl" />
        <p className="eyebrow mb-3">Page not found</p>
        <h1 className="screen-heading mb-4">Let’s get you back.</h1>
        <p className="text-base leading-relaxed text-muted-foreground mb-6">This page may have moved, or the link is no longer available.</p>
        <Link to="/" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground">
          <ArrowLeft size={18} aria-hidden="true" />Back to CineGeek
        </Link>
      </section>
    </main>
  );
};

export default NotFound;
