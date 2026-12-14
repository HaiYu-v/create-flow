export type CriterionEvaluator = 'agent' | 'jev' | 'python' | 'human'
export type CriterionJudgeType = 'score' | 'choice'

export interface CriterionOptionItem {
  key: string
  description: string
}

export interface QualityCriterionItem {
  id: string
  label: string
  evaluator: CriterionEvaluator
  judgeType: CriterionJudgeType
  instructions: string
  maxScore: number
  minScore: number
  levels: string[]
  options: CriterionOptionItem[]
  passOptions: string[]
  pythonCode?: string
  jevModel?: string
  aiPreReview?: boolean
  weight: number
  required: boolean
}
