import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";

import { ExpressionEditor } from "@/components/expression-editor";
import { Button } from "@/components/ui/button";
import {
  checkSamples,
  NO_SAMPLES,
  type SamplesSaid,
  says,
  UpstreamSamples,
  withSamples,
} from "@/components/upstream-samples";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import { useCreateUpstream } from "@/lib/upstreams";
import { routes } from "@/router";

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;

// The server's rules for a name, checked here so a mistake shows at once.
const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give it a name.")
    .max(200, "A name is at most 200 characters."),
  method: z.enum(METHODS),
  url: z.string().trim().min(1, "Add a URL."),
});
type Values = z.infer<typeof schema>;

// A placeholder that's a plain name, {{ user_id }}, is a parameter.
const PARAMETER = /\{\{\s*([a-z][a-z0-9_]{0,63})\s*\}\}/g;

// namesIn is the parameters a URL reads, each once, in order.
const namesIn = (url: string) => [
  ...new Set([...url.matchAll(PARAMETER)].map((m) => m[1]!)),
];

const NO_SAID: SamplesSaid = { responses: [] };

// Where the server's problems with a new upstream go, by pointer.
const fieldOf: Record<string, keyof Values> = {
  "/name": "name",
  "/definition/request/method": "method",
  "/definition/request/url": "url",
};

// CreateUpstreamDialog makes an upstream from a name, the call it makes and
// its samples (plan 07): each name its URL reads in a placeholder a
// parameter, a sample input for them, and a sample of each response the API
// can give. Its page adds the rest: headers, a body, retries.
export function CreateUpstreamDialog() {
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [samples, setSamples] = useState(NO_SAMPLES);
  const [samplesSaid, setSamplesSaid] = useState(NO_SAID);
  const navigate = useNavigate();
  const create = useCreateUpstream();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", method: "GET", url: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const names = namesIn(useWatch({ control: form.control, name: "url" }));

  async function onSubmit({ name, method, url }: Values) {
    setFormError(undefined);
    const said = checkSamples(samples, namesIn(url));
    if (says(said)) {
      setSamplesSaid(said);
      return;
    }
    try {
      const found = namesIn(url);
      const made = await create.mutateAsync({
        name,
        definition: withSamples(
          {
            ...(found.length > 0 && {
              parameters: found.map((n) => ({ name: n })),
            }),
            request: { method, url },
          },
          samples,
        ),
      });
      setOpen(false);
      void navigate(routes.upstream(made.upstream.id));
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setFormError("Something went wrong.");
        return;
      }
      if (err.status === 409) {
        form.setError("name", {
          message: "An upstream already has that name.",
        });
        return;
      }
      let placed = false;
      for (const e of err.problem?.errors ?? []) {
        const field = fieldOf[e.pointer];
        if (field) {
          form.setError(field, { message: e.detail });
          placed = true;
        }
      }
      if (!placed) setFormError(err.message);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          form.reset();
          setFormError(undefined);
          setSamples(NO_SAMPLES);
          setSamplesSaid(NO_SAID);
        }
      }}
    >
      <DialogTrigger render={<Button />}>New upstream</DialogTrigger>
      <DialogContent className="max-h-screen overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New upstream</DialogTitle>
          <DialogDescription>
            An API steps call, saved once with its samples. Each name its URL
            reads, as{" "}
            <span className="font-mono text-xs">{"{{ user_id }}"}</span>, is a
            parameter a step gives it.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="upstream-name">Name</FieldLabel>
              <Input
                id="upstream-name"
                placeholder="Users API"
                aria-invalid={!!errors.name}
                {...form.register("name")}
              />
              <FieldError errors={[errors.name]} />
            </Field>
            <Field data-invalid={!!errors.url}>
              <FieldLabel id="upstream-url-label">URL</FieldLabel>
              <div className="flex gap-2">
                <Controller
                  control={form.control}
                  name="method"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(m) => m && field.onChange(m)}
                    >
                      <SelectTrigger
                        aria-label="Method"
                        className="font-mono text-xs"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {METHODS.map((m) => (
                          <SelectItem
                            key={m}
                            value={m}
                            className="font-mono text-xs"
                          >
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <Controller
                  control={form.control}
                  name="url"
                  render={({ field }) => (
                    <ExpressionEditor
                      id="upstream-url"
                      labelledBy="upstream-url-label"
                      template
                      placeholder="https://api.example.com/v1/users/{{ user_id }}"
                      invalid={!!errors.url}
                      value={field.value}
                      onChange={field.onChange}
                    />
                  )}
                />
              </div>
              <FieldError errors={[errors.url, errors.method]} />
            </Field>
            <UpstreamSamples
              id="upstream"
              value={samples}
              onChange={(next) => {
                setSamples(next);
                setSamplesSaid(NO_SAID);
              }}
              parameters={names}
              said={samplesSaid}
            />
            {formError && (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            )}
          </FieldGroup>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Making…" : "Make"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
