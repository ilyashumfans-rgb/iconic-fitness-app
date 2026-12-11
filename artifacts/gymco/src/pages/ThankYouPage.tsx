import { useEffect } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Facebook,
  MapPin,
  Phone,
  Instagram,
  Youtube,
} from "lucide-react";
import { WhatsAppButton } from "@/components/WhatsAppButton";

const basePath = import.meta.env.BASE_URL.replace(/\/+$/, "");
const homeHref = basePath || "/";
const logoSrc = `${basePath}/media/iconic-fitness-logo-transparent.png`;

const socialLinks = [
  {
    label: "Instagram",
    href: "https://www.instagram.com/iconicfitness_official/",
    Icon: Instagram,
  },
  {
    label: "Facebook",
    href: "https://www.facebook.com/iconicfitnessindiaofficial",
    Icon: Facebook,
  },
  {
    label: "YouTube",
    href: "https://www.youtube.com/c/IconicFitnessIndia",
    Icon: Youtube,
  },
];

export default function ThankYouPage() {
  useEffect(() => {
    document.title = "Thank You | Iconic Fitness";
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    description?.setAttribute(
      "content",
      "Your Iconic Fitness enquiry has been received. Our team will contact you shortly.",
    );
  }, []);

  return (
    <main
      className="min-h-screen overflow-hidden bg-[#080a09] text-white"
      data-testid="page-thank-you"
    >
      <header className="border-b border-white/10 bg-black">
        <div className="mx-auto flex h-32 max-w-6xl items-center px-6 sm:h-36">
          <a href={homeHref} aria-label="Iconic Fitness home" className="inline-flex">
            <img
              src={logoSrc}
              alt="Iconic Fitness — The Fitness Company"
              className="h-24 w-24 object-contain sm:h-28 sm:w-28"
            />
          </a>
        </div>
      </header>

      <div className="relative px-4 py-7 sm:px-6 sm:py-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-80"
          style={{
            background:
              "radial-gradient(ellipse at 50% 0%, rgba(108, 174, 42, 0.14), transparent 68%)",
          }}
        />

        <section className="relative mx-auto max-w-[580px] rounded-[30px] border border-white/10 bg-[#111412] px-5 py-8 shadow-[0_28px_90px_rgba(0,0,0,0.48)] sm:rounded-[34px] sm:px-10 sm:py-11">
          <div className="mx-auto flex h-32 w-32 items-center justify-center rounded-full bg-lime-400/[0.08]">
            <CheckCircle2
              className="h-[76px] w-[76px] text-[#80c83c]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </div>

          <div className="mt-7 text-center">
            <h1 className="text-4xl font-extrabold tracking-tight sm:text-[52px]">
              Thank You!
            </h1>
            <p className="mx-auto mt-5 max-w-[470px] text-lg font-medium leading-[1.7] text-[#aab0bc] sm:text-[24px]">
              We&apos;ve received your details. Our team will contact you shortly
              to help you start your fitness journey with Iconic Fitness!
            </p>
          </div>

          <div className="mt-8 rounded-[24px] border border-lime-300/15 bg-[linear-gradient(135deg,rgba(57,91,32,0.38),rgba(25,38,24,0.72))] px-5 py-7 text-center sm:mt-10 sm:px-8">
            <h2 className="text-[25px] font-extrabold leading-tight text-[#83cb3d] sm:text-[30px]">
              <span aria-hidden="true">💪 </span>
              Get ready to transform your life!
            </h2>
            <p className="mx-auto mt-4 max-w-sm text-base leading-relaxed text-[#aab0bc] sm:text-xl">
              Our expert team is excited to help you achieve your fitness goals.
            </p>
          </div>

          <section
            aria-labelledby="thank-you-next-title"
            className="mt-8 rounded-[24px] bg-[#171f2b] px-5 py-6 sm:px-8 sm:py-7"
          >
            <h2
              id="thank-you-next-title"
              className="text-xl font-bold sm:text-[25px]"
            >
              What happens next?
            </h2>
            <ol className="mt-5 space-y-4">
              {[
                "Our team will call you within 24 hours",
                "We’ll discuss your fitness goals and preferences",
                "Schedule a free gym tour at your nearest location",
              ].map((step, index) => (
                <li
                  key={step}
                  className="flex items-start gap-4 text-base leading-relaxed text-[#adb4c1] sm:text-xl"
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#82ca3c] text-sm font-extrabold text-[#10150d]">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </section>

          <div className="mt-8 flex flex-col items-center gap-5 text-[#aab0bc]">
            <a
              href="tel:07026276888"
              className="inline-flex items-center gap-3 text-lg font-semibold transition-colors hover:text-white sm:text-xl"
            >
              <Phone className="h-6 w-6" aria-hidden="true" />
              +91 70262 76888
            </a>
            <div className="inline-flex items-center gap-3 text-center text-lg font-semibold sm:text-xl">
              <MapPin className="h-6 w-6 shrink-0" aria-hidden="true" />
              18+ Locations in Bangalore
            </div>
          </div>

          <a
            href={homeHref}
            className="mx-auto mt-8 flex min-h-[68px] w-full max-w-[310px] items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-[#83d13b] to-[#65ae2e] px-6 text-xl font-extrabold text-[#11180e] shadow-[0_12px_30px_rgba(97,173,43,0.2)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lime-300 sm:mt-10 sm:min-h-[78px] sm:text-2xl"
          >
            Back to Home
            <ArrowRight className="h-6 w-6" aria-hidden="true" />
          </a>

          <div className="mt-8 border-t border-white/10 pt-7 text-center">
            <p className="text-base text-[#aab0bc] sm:text-lg">
              Follow us for fitness tips &amp; updates
            </p>
            <div className="mt-5 flex justify-center gap-4">
              {socialLinks.map(({ label, href, Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Follow Iconic Fitness on ${label}`}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1a2433] text-[#aab4c4] transition-colors hover:bg-[#27354a] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime-300"
                >
                  <Icon className="h-7 w-7" aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        </section>
      </div>

      <WhatsAppButton />
    </main>
  );
}
