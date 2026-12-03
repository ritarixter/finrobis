import { useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router";

import { AuthError, login } from "~/api/auth";
import logo from "~/assets/images/logo.svg";
import { Button, InputField, LinkButton } from "~/components/ui";
import { content_en } from "~/constants/content_en";

import styles from "./LoginPage.module.scss";

const content = content_en.pages.login;

const ACCOUNT_HOME = "/account/wallets";
const BECOME_CLIENT_PATH = "/company/contact";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldErrors = {
  login?: string;
  password?: string;
};

export default function LoginPage() {
  const navigate = useNavigate();
  const loginInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const validate = (): FieldErrors => {
    const errors: FieldErrors = {};
    const email = loginValue.trim();
    if (!email) errors.login = content.errors.loginRequired;
    else if (!EMAIL_PATTERN.test(email)) errors.login = content.errors.loginInvalid;
    if (!password) errors.password = content.errors.passwordRequired;
    return errors;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const errors = validate();
    setFieldErrors(errors);
    setFormError(null);

    if (errors.login) {
      loginInputRef.current?.focus();
      return;
    }
    if (errors.password) {
      passwordInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await login({ login: loginValue, password });
      void navigate(ACCOUNT_HOME, { replace: true });
    } catch (error) {
      const invalidCredentials = error instanceof AuthError && error.code === "invalid_credentials";
      setFormError(invalidCredentials ? content.errors.invalidCredentials : content.errors.network);
      setPassword("");
      passwordInputRef.current?.focus();
      setSubmitting(false);
    }
  };

  const goTo = (path: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    void navigate(path);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/" className={styles.brand}>
          <img className={styles.logo} src={logo} alt={content.logoAlt} />
        </Link>
        <LinkButton href="/" className={styles.homeLink} onClick={goTo("/")}>
          {content.homeLink}
        </LinkButton>
      </header>

      <main className={styles.main}>
        <section className={styles.card} aria-labelledby="login-title">
          <h1 id="login-title" className={styles.title}>
            {content.title}
          </h1>
          <p className={styles.subtitle}>{content.subtitle}</p>

          <form className={styles.form} noValidate onSubmit={(event) => void handleSubmit(event)}>
            {formError ? (
              <div className={styles.formError} role="alert">
                {formError}
              </div>
            ) : null}

            <InputField
              ref={loginInputRef}
              controlSize="lg"
              label={content.fields.login.label}
              placeholder={content.fields.login.placeholder}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={loginValue}
              error={fieldErrors.login}
              onChange={(event) => {
                setLoginValue(event.currentTarget.value);
                if (fieldErrors.login)
                  setFieldErrors((current) => ({ ...current, login: undefined }));
                if (formError) setFormError(null);
              }}
            />

            <InputField
              ref={passwordInputRef}
              controlSize="lg"
              label={content.fields.password.label}
              type={passwordVisible ? "text" : "password"}
              name="password"
              autoComplete="current-password"
              value={password}
              error={fieldErrors.password}
              onChange={(event) => {
                setPassword(event.currentTarget.value);
                if (fieldErrors.password) {
                  setFieldErrors((current) => ({ ...current, password: undefined }));
                }
                if (formError) setFormError(null);
              }}
              trailingContent={
                <Button
                  appearance="ghost"
                  size="sm"
                  className={styles.passwordToggle}
                  aria-label={
                    passwordVisible
                      ? content.fields.password.hideLabel
                      : content.fields.password.showLabel
                  }
                  aria-pressed={passwordVisible}
                  onClick={() => setPasswordVisible((visible) => !visible)}
                >
                  {passwordVisible ? content.fields.password.hide : content.fields.password.show}
                </Button>
              }
            />

            <Button
              type="submit"
              appearance="primary"
              size="lg"
              pill
              fullWidth
              loading={submitting}
            >
              {submitting ? content.submitting : content.submit}
            </Button>
          </form>

          <Button
            appearance="secondary"
            size="lg"
            pill
            fullWidth
            className={styles.signUp}
            onClick={() => void navigate(BECOME_CLIENT_PATH)}
          >
            <span className={styles.signUpPrompt}>{content.signUp.prompt}</span>{" "}
            <span className={styles.signUpAction}>{content.signUp.action}</span>
          </Button>
        </section>
      </main>

      <footer className={styles.footer}>
        <span>{content.footer.copyright}</span>
        <nav className={styles.footerLinks} aria-label={content.footer.navigationLabel}>
          <LinkButton href="/terms" onClick={goTo("/terms")}>
            {content.footer.terms}
          </LinkButton>
          <LinkButton href="/privacypolicy" onClick={goTo("/privacypolicy")}>
            {content.footer.privacy}
          </LinkButton>
        </nav>
      </footer>
    </div>
  );
}
