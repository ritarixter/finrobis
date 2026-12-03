import type { Route } from "./+types/login";
import LoginPage from "~/pages/LoginPage/LoginPage";
import { content_en } from "~/constants/content_en";

export function meta(_: Route.MetaArgs) {
  const { login } = content_en.pages;
  return [{ title: login.meta.title }, { name: "description", content: login.meta.description }];
}

export default function Login() {
  return <LoginPage />;
}
