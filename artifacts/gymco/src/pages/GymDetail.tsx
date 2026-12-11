import { useEffect, useState } from "react";
import { RatingDisplay, RatingStars } from "@/components/RatingDisplay";
import { useForm } from "react-hook-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useUser } from "@clerk/react";
import { useParams, Link } from "wouter";
import {
  useGetGym,
  useListGymClasses,
  getGetGymQueryKey,
  getListGymClassesQueryKey,
} from "@workspace/api-client-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Form } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import * as LucideIcons from "lucide-react";
import {
  MapPin,
  Clock,
  Info,
  Calendar,
  Check,
  Sparkles,
  ArrowRight,
  ChevronRight,
  Navigation,
  Dot,
} from "lucide-react";
import { format } from "date-fns";
import { GymGalleryMosaic } from "@/components/GymGalleryMosaic";
import { LeadEnquiryDialog } from "@/components/LeadEnquiryDialog";
import { usePublicGymDirectory } from "@/hooks/usePublicGymDirectory";

type AmenityRow = {
  id: number;
  name: string;
  description?: string;
  icon: string;
};
type HourRow = {
  dayOfWeek: number;
  isClosed: boolean;
  openMinute: number;
  closeMinute: number;
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Group-class timetable uses 1 = Mon … 7 = Sun.
const GX_DAY_FULL: Record<number, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};

function fmtClockTime(t: string): string {
  const [hStr, m] = t.split(":");
  const h = Number(hStr);
  if (Number.isNaN(h)) return t;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m ?? "00"} ${period}`;
}

function fmtMinutes(m: number): string {
  const safe = Math.max(0, Math.min(1440, Math.round(m)));
  const h = Math.floor(safe / 60);
  const mm = safe % 60;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${String(mm).padStart(2, "0")} ${ampm}`;
}

function AmenityIcon({ name, className }: { name: string; className?: string }) {
  const lookup = (LucideIcons as unknown as Record<string, unknown>)[name];
  const Comp =
    typeof lookup === "function" || typeof lookup === "object"
      ? (lookup as React.ComponentType<{ className?: string }>)
      : Dot;
  try {
    return <Comp className={className} />;
  } catch {
    return <Dot className={className} />;
  }
}

type BranchReview = {
  id: number;
  reviewerName: string;
  branchName: string;
  reviewText: string;
  rating: number;
  isSample: boolean;
  isMemberReview: boolean;
  createdAt: string;
  moderationStatus?: "pending" | "approved" | "rejected" | null;
};
type ReviewForm = { rating: number; text: string };
type ReviewList = { reviews: BranchReview[]; averageRating: number | null; reviewCount: number };

async function reviewRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.error === "string") detail = body.error;
      else if (typeof body.message === "string") detail = body.message;
    } catch { /* Keep HTTP status if the server did not return JSON. */ }
    throw new Error(detail);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

function BranchRatingBadge({ gymId }: { gymId: number }) {
  const { data } = useQuery({
    queryKey: ["gym-reviews", gymId],
    queryFn: ({ signal }) => reviewRequest<ReviewList>(`/gyms/${gymId}/reviews`, { signal }),
    staleTime: 30_000,
  });
  return <span data-testid="text-gym-real-rating" className="inline-flex items-center">
    {data?.averageRating != null ? <a href="#branch-reviews-heading" className="hover:underline"><RatingDisplay rating={data.averageRating} count={data.reviewCount} size="xs" /></a> : "No ratings yet"}
  </span>;
}

function BranchReviews({ gymId }: { gymId: number }) {
  const client = useQueryClient();
  let signedIn = false;
  let authLoaded = false;
  let userId: string | null = null;
  try {
    const auth = useUser();
    signedIn = !!auth.isSignedIn;
    authLoaded = auth.isLoaded;
    userId = auth.isLoaded && auth.isSignedIn ? auth.user?.id ?? null : null;
  } catch { authLoaded = true; /* Clerk is not configured; render guest controls. */ }
  const reviews = useQuery({
    queryKey: ["gym-reviews", gymId],
    queryFn: ({ signal }) => reviewRequest<ReviewList>(`/gyms/${gymId}/reviews`, { signal }),
    staleTime: 30_000,
  });
  const mine = useQuery({
    queryKey: ["gym-reviews-mine", gymId, userId],
    queryFn: ({ signal }) => reviewRequest<{ review: BranchReview | null }>(`/gyms/${gymId}/reviews/mine`, { signal }),
    enabled: authLoaded && signedIn && !!userId,
    retry: false,
    staleTime: 30_000,
    gcTime: 0,
  });
  const form = useForm<ReviewForm>({ defaultValues: { rating: 5, text: "" } });
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const ownReview = mine.data?.review;
  useEffect(() => {
    form.reset({ rating: 5, text: "" });
    setActionError(null);
    setConfirmRemove(false);
  }, [form.reset, gymId, userId, authLoaded]);
  useEffect(() => {
    form.reset({ rating: ownReview?.rating ?? 5, text: ownReview?.reviewText ?? "" });
  }, [form.reset, ownReview]);
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["gym-reviews", gymId] }),
      client.invalidateQueries({ queryKey: ["gym-reviews-mine", gymId, userId] }),
    ]);
  };
  const save = async (values: ReviewForm) => {
    setActionError(null);
    setSaving(true);
    try {
      await reviewRequest(`/gyms/${gymId}/reviews/mine`, {
        method: "PUT",
        body: JSON.stringify({ rating: values.rating, text: values.text.trim() }),
      });
      await refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not submit review.");
    } finally { setSaving(false); }
  };
  const remove = async () => {
    setActionError(null);
    setSaving(true);
    try {
      await reviewRequest(`/gyms/${gymId}/reviews/mine`, { method: "DELETE" });
      setConfirmRemove(false);
      await refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not remove review.");
    } finally { setSaving(false); }
  };

  return <section aria-labelledby="branch-reviews-heading" className="space-y-5">
    <div>
      <h2 id="branch-reviews-heading" className="text-xl font-bold">Branch reviews</h2>
      {reviews.data && <p data-testid="text-branch-rating" className="mt-1 text-sm text-muted-foreground">
        {reviews.data.averageRating === null ? "No genuine ratings yet" : <RatingDisplay rating={reviews.data.averageRating} count={reviews.data.reviewCount} size="md" className="text-foreground align-middle" />}
        {" "}· Illustrative samples are not counted.
      </p>}
    </div>
    {reviews.isLoading ? <p role="status">Loading reviews…</p>
      : reviews.isError ? <p role="alert" className="text-sm text-red-600">Could not load reviews. <Button data-testid="button-retry-branch-reviews" variant="link" onClick={() => void reviews.refetch()}>Retry</Button></p>
      : reviews.data?.reviews.length ? <div className="grid gap-3">
        {reviews.data.reviews.map((review) => <Card key={review.id} data-testid={`card-branch-review-${review.id}`} className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{review.reviewerName}</strong>
              {review.isSample && <Badge variant="secondary">Illustrative sample · not customer feedback</Badge>}
              <span className="text-xs text-muted-foreground">{review.branchName}</span>
            </div>
            <div aria-label={`${review.rating} out of 5 stars`} className="my-2"><RatingStars rating={review.rating} starClassName="h-4 w-4" /></div>
            <p className="whitespace-pre-wrap break-words text-sm">{review.reviewText}</p>
            <time className="mt-2 block text-xs text-muted-foreground" dateTime={review.createdAt}>{new Date(review.createdAt).toLocaleDateString()}</time>
          </CardContent>
        </Card>)}
      </div> : <p className="text-sm text-muted-foreground">No published reviews yet.</p>}
    {!authLoaded ? <p role="status">Checking sign-in…</p> : !signedIn ?
      <p className="text-sm text-muted-foreground">Have feedback about this branch? <Link data-testid="link-review-sign-in" href="/sign-in" className="font-semibold text-primary underline">Sign in to write a review</Link>.</p>
      : <>
        <Card className="border-border bg-card"><CardContent className="p-5">
          <h3 className="font-bold">{ownReview ? "Your branch review" : "Write a branch review"}</h3>
          <p className="mt-1 mb-4 text-sm text-muted-foreground">Only active members whose home branch is this gym can submit a review. Submissions are reviewed before appearing publicly.</p>
          {mine.isLoading ? <p role="status">Loading your review…</p> : mine.isError ?
            <p role="alert" data-testid="error-my-branch-review" className="text-sm text-red-600">{mine.error instanceof Error ? mine.error.message : "Could not load your review."} <Button data-testid="button-retry-my-branch-review" variant="link" onClick={() => void mine.refetch()}>Retry</Button></p>
            : <>
              {ownReview && <p data-testid="status-my-branch-review" className="mb-4 text-sm font-medium">Status: {ownReview.moderationStatus === "approved" ? "Approved" : ownReview.moderationStatus === "rejected" ? "Rejected — edit and resubmit for review" : "Pending approval"}</p>}
              <Form {...form}><form onSubmit={form.handleSubmit((values) => void save(values))} className="space-y-3">
                <div><Label htmlFor="branch-review-rating">Rating</Label><select id="branch-review-rating" data-testid="select-branch-review-rating" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" {...form.register("rating", { valueAsNumber: true, required: true, min: 1, max: 5 })}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} {n === 1 ? "star" : "stars"}</option>)}</select></div>
                <div><Label htmlFor="branch-review-text">Your experience</Label><Textarea id="branch-review-text" data-testid="input-branch-review-text" maxLength={2000} rows={4} {...form.register("text", { required: "Please write your review.", validate: (value) => !!value.trim() || "Please write your review." })} />{form.formState.errors.text && <p role="alert" className="text-sm text-red-600">{form.formState.errors.text.message}</p>}</div>
                {actionError && <p role="alert" data-testid="error-branch-review-action" className="text-sm text-red-600">{actionError}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button data-testid="button-submit-branch-review" type="submit" disabled={saving}>{saving ? "Saving…" : ownReview ? "Resubmit review" : "Submit for approval"}</Button>
                  {ownReview && !confirmRemove && <Button data-testid="button-remove-branch-review" type="button" variant="outline" disabled={saving} onClick={() => setConfirmRemove(true)}>Remove review</Button>}
                </div>
                {confirmRemove && <div className="flex items-center gap-2"><span className="text-sm">Remove your review?</span><Button data-testid="button-confirm-remove-branch-review" type="button" variant="destructive" disabled={saving} onClick={() => void remove()}>Yes, remove</Button><Button data-testid="button-cancel-remove-branch-review" type="button" variant="outline" onClick={() => setConfirmRemove(false)}>Cancel</Button></div>}
              </form></Form>
            </>}
        </CardContent></Card>
      </>}
  </section>;
}

export default function GymDetail() {
  const { gymId } = useParams();
  const id = Number(gymId);
  const { gymCount } = usePublicGymDirectory();

  const { data: gym, isLoading } = useGetGym(id, {
    query: { enabled: !!id, queryKey: getGetGymQueryKey(id) },
  });
  const { data: classes, isLoading: loadingClasses } = useListGymClasses(id, {
    query: { enabled: !!id, queryKey: getListGymClassesQueryKey(id) },
  });

  const [amenityData, setAmenityData] = useState<{
    catalog: AmenityRow[];
    custom: AmenityRow[];
  } | null>(null);
  const [weeklyHours, setWeeklyHours] = useState<HourRow[] | null>(null);
  const [workouts, setWorkouts] = useState<
    {
      id: number;
      name: string;
      slug: string;
      description: string;
      icon: string;
      color: string;
      imageUrl: string;
    }[]
  >([]);
  const [workoutSessions, setWorkoutSessions] = useState<
    {
      id: number;
      workoutId: number;
      dayOfWeek: number;
      startMinute: number;
      endMinute: number;
      instructor: string;
    }[]
  >([]);
  const [groupSchedule, setGroupSchedule] = useState<
    {
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      className: string;
      sortOrder: number;
    }[]
  >([]);

  useEffect(() => {
    if (!id) return;
    let abort = false;
    (async () => {
      try {
        const [amRes, hrRes, wkRes, wsRes, schRes] = await Promise.all([
          fetch(`/api/gyms/${id}/amenities`),
          fetch(`/api/gyms/${id}/hours`),
          fetch(`/api/gyms/${id}/workouts`),
          fetch(`/api/gyms/${id}/workouts/sessions`),
          fetch(`/api/gyms/${id}/schedule`),
        ]);
        if (amRes.ok) {
          const a = await amRes.json();
          if (!abort) setAmenityData(a);
        }
        if (hrRes.ok) {
          const h = await hrRes.json();
          if (!abort) setWeeklyHours(h);
        }
        if (wkRes.ok) {
          const w = await wkRes.json();
          if (!abort) setWorkouts(w);
        }
        if (wsRes.ok) {
          const s = await wsRes.json();
          if (!abort) setWorkoutSessions(s);
        }
        if (schRes.ok) {
          const sch = await schRes.json();
          if (!abort) setGroupSchedule(sch);
        }
      } catch {
        // silent — fall back to gym.amenities/hours fields
      }
    })();
    return () => {
      abort = true;
    };
  }, [id]);

  if (isLoading) {
    return (
      <div className="space-y-6 animate-in fade-in duration-500">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-[280px] md:h-[460px] w-full rounded-2xl md:rounded-3xl" />
        <div className="space-y-4">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-4 w-1/3" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-20" />
          </div>
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  if (!gym) return <div className="p-8 text-center">Gym not found</div>;

  const galleryImages =
    gym.gallery && gym.gallery.length > 0
      ? gym.gallery
      : gym.heroImage
        ? [gym.heroImage]
        : [];

  return (
    <div className="pb-16 animate-in fade-in duration-500 space-y-6">
      {/* Breadcrumb */}
      <nav className="text-xs md:text-sm flex items-center gap-1.5 text-muted-foreground font-medium">
        <Link href="/">
          <span className="hover:text-foreground transition-colors cursor-pointer">
            Home
          </span>
        </Link>
        <ChevronRight className="h-3.5 w-3.5 opacity-50" />
        <Link href="/explore">
          <span className="hover:text-foreground transition-colors cursor-pointer">
            Browse Gyms
          </span>
        </Link>
        <ChevronRight className="h-3.5 w-3.5 opacity-50" />
        <span className="text-foreground font-bold truncate">{gym.name}</span>
      </nav>

      {/* Gallery mosaic at top */}
      <GymGalleryMosaic
        images={galleryImages}
        gymName={gym.name}
        videoUrl={gym.videoUrl ?? null}
      />

      {/* Gym header row — name, badges, location */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <div className="lg:col-span-2 space-y-8">
          <header>
            <div className="flex items-center gap-2 mb-3 flex-wrap">
              {gym.isPremium && (
                <Badge className="bg-gradient-brand text-white border-none font-black uppercase tracking-wider px-2.5">
                  <Sparkles className="h-3 w-3 mr-1" />
                  Elite
                </Badge>
              )}
               <Badge
                variant="secondary"
                className="bg-secondary text-foreground border-none font-bold"
              >
                 {id > 0 && <BranchRatingBadge gymId={id} />}
              </Badge>
              {gym.openNow && (
                <Badge
                  variant="secondary"
                  className="bg-green-100 text-green-700 border-none font-bold uppercase tracking-wider"
                >
                  Open now
                </Badge>
              )}
              <span className="text-xs text-muted-foreground font-medium">
                Group Classes
              </span>
            </div>
            <div className="flex items-center gap-4">
              {gym.logoUrl ? (
                <div className="h-16 w-16 md:h-20 md:w-20 rounded-2xl bg-white ring-2 ring-border shadow-md overflow-hidden shrink-0">
                  <img
                    src={gym.logoUrl}
                    alt={`${gym.name} logo`}
                    className="h-full w-full object-cover"
                  />
                </div>
              ) : null}
              <h1 className="text-3xl md:text-5xl font-black tracking-tight leading-tight">
                {gym.name}
              </h1>
            </div>
          </header>

          {/* Location + hours card (cult.fit style) */}
          <Card className="border-border bg-card">
            <CardContent className="p-0 divide-y divide-border">
              <div className="p-5 md:p-6 flex items-start gap-4">
                <div className="h-10 w-10 rounded-full bg-secondary inline-flex items-center justify-center shrink-0">
                  <MapPin className="h-5 w-5 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold">
                    {gym.area} <span className="text-muted-foreground">•</span>{" "}
                    {gym.city}
                  </div>
                  <div className="text-sm text-muted-foreground mt-0.5">
                    {gym.address}
                  </div>
                </div>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    `${gym.name} ${gym.address}`,
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-black uppercase tracking-wider text-primary hover:opacity-80 transition-opacity shrink-0"
                >
                  <Navigation className="h-4 w-4" />
                  Navigate
                </a>
              </div>
              <div className="p-5 md:p-6 flex items-start gap-4">
                <div className="h-10 w-10 rounded-full bg-secondary inline-flex items-center justify-center shrink-0">
                  <Clock className="h-5 w-5 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold">{gym.hours}</div>
                  <div className="text-sm text-green-600 font-bold mt-0.5">
                    {gym.openNow ? "Open now" : "Closed"}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* About */}
          <section>
            <h2 className="text-xl font-bold mb-3 flex items-center">
              <Info className="h-5 w-5 mr-2 text-primary" /> About
            </h2>
            <p className="text-muted-foreground leading-relaxed">{gym.about}</p>
          </section>

          {/* Amenities */}
          <section>
            <h2 className="text-xl font-bold mb-3">Amenities</h2>
            {amenityData &&
            (amenityData.catalog.length > 0 ||
              amenityData.custom.length > 0) ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {[...amenityData.catalog, ...amenityData.custom].map((a) => (
                  <div
                    key={`a-${a.id}-${a.name}`}
                    className="flex items-center gap-2.5 rounded-xl border border-border bg-secondary/40 px-3 py-2.5"
                    title={a.description ?? ""}
                  >
                    <span className="h-8 w-8 rounded-full bg-primary/10 inline-flex items-center justify-center shrink-0">
                      <AmenityIcon
                        name={a.icon}
                        className="h-4 w-4 text-primary"
                      />
                    </span>
                    <span className="text-sm font-semibold truncate">
                      {a.name}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {gym.amenities.map((amenity) => (
                  <span
                    key={amenity}
                    className="bg-secondary text-secondary-foreground px-3 py-1.5 rounded-lg text-sm font-medium"
                  >
                    {amenity}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Workouts offered */}
          {workouts.length > 0 && (
            <section>
              <h2 className="text-xl font-bold mb-3 flex items-center">
                <Sparkles className="h-5 w-5 mr-2 text-primary" /> Workouts
                offered
              </h2>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                {workouts.map((w) => (
                  <div
                    key={w.id}
                    className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm"
                    title={w.description}
                  >
                    <div
                      className={`h-14 w-14 rounded-xl bg-gradient-to-br ${w.color || "from-lime-500 to-green-500"} flex items-center justify-center text-white shadow`}
                    >
                      <AmenityIcon name={w.icon} className="h-6 w-6" />
                    </div>
                    <div className="text-xs font-bold text-center leading-tight">
                      {w.name}
                    </div>
                  </div>
                ))}
              </div>

              {workoutSessions.length > 0 && (
                <Card className="mt-4 border-border bg-card">
                  <CardContent className="p-0 divide-y divide-border">
                    {[0, 1, 2, 3, 4, 5, 6]
                      .map((day) => ({
                        day,
                        rows: workoutSessions.filter(
                          (s) => s.dayOfWeek === day,
                        ),
                      }))
                      .filter((g) => g.rows.length > 0)
                      .map((g) => (
                        <div key={g.day} className="px-5 py-3">
                          <div className="text-[11px] uppercase tracking-wider font-bold text-primary mb-2">
                            {
                              [
                                "Sunday",
                                "Monday",
                                "Tuesday",
                                "Wednesday",
                                "Thursday",
                                "Friday",
                                "Saturday",
                              ][g.day]
                            }
                          </div>
                          <div className="space-y-1.5">
                            {g.rows.map((s) => {
                              const w = workouts.find(
                                (x) => x.id === s.workoutId,
                              );
                              return (
                                <div
                                  key={s.id}
                                  className="flex items-center justify-between gap-3 text-sm"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {w && (
                                      <span
                                        className={`h-7 w-7 rounded-md bg-gradient-to-br ${w.color || "from-lime-500 to-green-500"} flex items-center justify-center text-white shrink-0`}
                                      >
                                        <AmenityIcon
                                          name={w.icon}
                                          className="h-3.5 w-3.5"
                                        />
                                      </span>
                                    )}
                                    <span className="font-semibold truncate">
                                      {w?.name ?? "Workout"}
                                    </span>
                                    {s.instructor && (
                                      <span className="text-xs text-muted-foreground truncate">
                                        · {s.instructor}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-xs text-muted-foreground whitespace-nowrap font-medium">
                                    {fmtMinutes(s.startMinute)} –{" "}
                                    {fmtMinutes(s.endMinute)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                  </CardContent>
                </Card>
              )}
            </section>
          )}

          {/* Weekly hours */}
          {weeklyHours && weeklyHours.length === 7 && (
            <section>
              <h2 className="text-xl font-bold mb-3 flex items-center">
                <Clock className="h-5 w-5 mr-2 text-primary" /> Weekly hours
              </h2>
              <Card className="border-border bg-card">
                <CardContent className="p-0 divide-y divide-border">
                  {weeklyHours.map((h) => (
                    <div
                      key={h.dayOfWeek}
                      className="px-5 py-3 flex items-center justify-between"
                    >
                      <span className="font-semibold text-sm">
                        {DAY_NAMES[h.dayOfWeek]}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {h.isClosed
                          ? "Closed"
                          : `${fmtMinutes(h.openMinute)} – ${fmtMinutes(h.closeMinute)}`}
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>
          )}

          {/* Weekly group-class timetable */}
          {groupSchedule.length > 0 && (
            <section>
              <h2 className="text-xl font-bold mb-3 flex items-center">
                <Clock className="h-5 w-5 mr-2 text-primary" /> Group Class
                Timetable
              </h2>
              <Card className="border-border bg-card overflow-hidden">
                <CardContent className="p-0 divide-y divide-border">
                  {Array.from(
                    groupSchedule.reduce((map, s) => {
                      const arr = map.get(s.dayOfWeek) ?? [];
                      arr.push(s);
                      map.set(s.dayOfWeek, arr);
                      return map;
                    }, new Map<number, typeof groupSchedule>()),
                  )
                    .sort((a, b) => a[0] - b[0])
                    .map(([day, daySlots]) => (
                      <div key={day} className="px-5 py-4">
                        <div className="text-xs font-bold uppercase tracking-wider text-primary mb-2">
                          {GX_DAY_FULL[day] ?? `Day ${day}`}
                        </div>
                        <div className="space-y-2">
                          {daySlots
                            .slice()
                            .sort(
                              (a, b) =>
                                a.sortOrder - b.sortOrder ||
                                a.startTime.localeCompare(b.startTime),
                            )
                            .map((s, i) => (
                              <div
                                key={i}
                                className="flex items-center justify-between gap-3"
                              >
                                <span className="font-semibold text-sm">
                                  {s.className}
                                </span>
                                <span className="text-xs text-muted-foreground whitespace-nowrap font-medium tabular-nums">
                                  {fmtClockTime(s.startTime)} –{" "}
                                  {fmtClockTime(s.endTime)}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    ))}
                </CardContent>
              </Card>
            </section>
          )}

          {/* Enroll CTA */}
           <BranchReviews gymId={id} />
          <section className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-card via-card to-secondary/40 p-8 md:p-10 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.18)]">
            <div className="absolute -top-24 -right-24 h-72 w-72 rounded-full bg-primary/20 blur-3xl" />
            <div className="absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-[hsl(84_60%_55%/0.22)] blur-3xl" />
            <div className="relative grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
              <div>
                <h3 className="text-2xl md:text-3xl font-black tracking-tight leading-tight">
                  Train at{" "}
                  <span className="text-gradient-brand">{gym.name}</span>{" "}
                  starting today
                </h3>
                <p className="text-muted-foreground mt-3 leading-relaxed">
                  Unlock your Iconic Fitness Pass today and begin your fitness
                  journey—no contracts, no hidden fees, just results!
                </p>
                <ul className="mt-5 space-y-2.5">
                  {[
                    "Unlimited access, 7 days a week",
                    gymCount === null
                      ? "Access every verified Iconic Fitness gym"
                      : `Access ${gymCount} gyms across Bengaluru`,
                  ].map((line) => (
                    <li
                      key={line}
                      className="flex items-start gap-2.5 text-sm font-medium"
                    >
                      <Check className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-col items-stretch gap-3 md:items-end">
                <div className="rounded-2xl bg-background/80 backdrop-blur border border-border p-6 w-full max-w-sm md:ml-auto shadow-md">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-lime-50 border border-lime-200 text-[11px] font-black uppercase tracking-wider text-primary">
                    <Sparkles className="h-3 w-3" />
                    Included with Iconic Fitness plan
                  </div>
                  <div className="mt-3 text-lg font-black leading-tight">
                    Get unlimited access to this gym
                  </div>
                  <div className="text-sm text-muted-foreground mt-1.5 leading-relaxed">
                    One Iconic Fitness membership unlocks this gym across
                    Bangaluru. Pick a plan that fits.
                  </div>

                  <Link href="/memberships">
                    <Button
                      size="lg"
                      className="mt-5 w-full bg-gradient-brand text-white border-none h-14 text-base font-black tracking-wide shadow-[0_16px_50px_-12px_hsl(91_56%_55%/0.6)] hover:opacity-95"
                    >
                      View plans <ArrowRight className="h-5 w-5 ml-1.5" />
                    </Button>
                  </Link>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Right sidebar: Book a class + Cultpass-style card */}
        <aside className="space-y-6 lg:sticky lg:top-24 self-start">
          <Card className="border-border bg-card overflow-hidden">
            <CardContent className="p-6">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div>
                  <h3 className="font-black text-lg leading-tight">
                    Book a class Today
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    Try out a class at this center to experience formats
                    first-hand.
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-3xl font-black text-gradient-brand leading-none">
                    2
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mt-0.5">
                    Free trial
                    <br />
                    classes
                  </div>
                </div>
              </div>
              <LeadEnquiryDialog
                kind="gym"
                gymId={gym.id}
                gymName={gym.name}
                source="gym-detail-try-for-free"
                title="Book your class"
                description={`Try a class at ${gym.name}. Share your details and our team will call you back to confirm a time.`}
                trigger={
                  <Button
                    variant="outline"
                    className="w-full font-black uppercase tracking-wider border-primary text-primary hover:bg-primary hover:text-primary-foreground"
                  >
                    Book a class
                  </Button>
                }
              />
            </CardContent>
          </Card>

          <Card className="border-border bg-gradient-to-br from-card to-secondary/30 overflow-hidden">
            <CardContent className="p-6">
              <div className="inline-flex items-center gap-1.5 mb-3">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                <span className="text-[11px] font-black uppercase tracking-[0.18em] text-primary">
                  Iconic Fitness Pass Elite
                </span>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed mb-4">
                Unlimited access to group classes & all Elite + Pro gyms across
                Bengaluru.
              </p>
              <div className="mb-4 text-sm font-bold text-foreground">
                One plan. Every gym.
              </div>
              <Link href="/memberships">
                <Button className="w-full bg-gradient-brand text-white border-none font-black uppercase tracking-wider">
                  See plans
                </Button>
              </Link>
            </CardContent>
          </Card>

          <Card className="border-border bg-card overflow-hidden">
            <div className="p-5 border-b border-border bg-card/50">
              <h3 className="font-bold flex items-center">
                <Calendar className="h-5 w-5 mr-2 text-primary" /> Upcoming
                Classes
              </h3>
            </div>
            <div className="divide-y divide-border">
              {loadingClasses ? (
                <div className="p-6 space-y-4">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : classes?.length === 0 ? (
                <div className="p-6 text-center text-muted-foreground text-sm">
                  No upcoming classes scheduled.
                </div>
              ) : (
                classes?.slice(0, 5).map((cls) => (
                  <Link key={cls.id} href={`/classes/${cls.id}`}>
                    <div className="p-4 hover:bg-secondary/50 cursor-pointer transition-colors flex items-center gap-4 group">
                      <div className="text-center w-14 shrink-0">
                        <div className="text-xs font-bold text-muted-foreground uppercase">
                          {format(new Date(cls.startsAt), "EEE")}
                        </div>
                        <div className="text-lg font-black text-primary">
                          {format(new Date(cls.startsAt), "HH:mm")}
                        </div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-bold truncate group-hover:text-primary transition-colors">
                          {cls.title}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {cls.durationMin} min • {cls.trainerName}
                        </div>
                      </div>
                    </div>
                  </Link>
                ))
              )}
            </div>
            {classes && classes.length > 5 && (
              <div className="p-4 bg-card/50">
                <Link href="/classes">
                  <Button variant="outline" className="w-full">
                    View all classes
                  </Button>
                </Link>
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
