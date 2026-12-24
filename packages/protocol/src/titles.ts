import { Schema } from "effect"

/** The titles a player can earn, in the order the Titles screen lists them. */
export const Title = Schema.Literals([
	"tuyul",
	"buto",
	"rahwana",
	"jago",
	"pendekar",
	"senopati",
	"mahapatih",
	"cakrawarti",
	"juru-kunci",
	"tiga-jurus",
	"kebal",
])
export type Title = typeof Title.Type

export const ComputerLevel = Schema.Literals(["easy", "medium", "hard"])
export type ComputerLevel = typeof ComputerLevel.Type

export const COMPUTER_TITLES = {
	easy: "tuyul",
	medium: "buto",
	hard: "rahwana",
} as const satisfies Record<ComputerLevel, Title>
