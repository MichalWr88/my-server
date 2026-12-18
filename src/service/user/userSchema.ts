import { z } from "zod";

// data that we need from user to register
export const createUserSchema = z.object({
  email: z.string(),
  password: z.string().min(6),
  name: z.string(),
  type: z.enum(["local", "prod"]),
});
//exporting the type to provide to the request Body
export type CreateUserInput = z.infer<typeof createUserSchema>;
// response schema for registering user
export const createUserResponseSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  type: z.enum(["local", "prod"]),
});

// same for login route
export const loginSchema = z.object({
  email: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? "Email is required"
          : "Email must be a string",
    })
    .email(),
  password: z.string().min(6),
  type: z.enum(["local", "prod"]),
});
export type LoginUserInput = z.infer<typeof loginSchema>;
export const loginResponseSchema = z.object({
  accessToken: z.string(),
});
